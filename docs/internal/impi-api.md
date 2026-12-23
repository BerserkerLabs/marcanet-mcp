# IMPI API notes

Marcanet 2.0 (`https://marcanet2.impi.gob.mx`) is a web application over a public JSON API. The API is unofficial for our purposes and has no published documentation. These notes come from observing the website in December 2026.

## Access

- Base path: `/ApiBusquedaMarcas`.
- `GET /antiforgery/token` opens a cookie session. `POST` requests send its token in `x-xsrf-token`. No login is needed.
- The client allows three requests at once and caches answers for five minutes.
- A 403, a 429 or a captcha page is reported as a block and is not retried around.

## Main endpoints

| Endpoint | Use |
| --- | --- |
| `/api/search/simple`, `/phonetic`, `/figurative`, `/advanced-unified` | Searches |
| `/api/Expediente/result-details` | Status and dates, in batches of 10 |
| `/api/Expediente` | Full case file |
| `/api/Logo`, `/api/Logo/archivo` | Logo and attached file |
| `/api/niza/clases/{class}/relacionadas` | Related classes |
| `/api/search-config/*` | Search fields and dropdown values |
| `/api/exportaciones/{id}` | Export jobs |
| `/api/Stadistics/*` | Statistics (IMPI's spelling) |

## Surprises

- **Status:** the label is unreliable. See [ADR 0001](../ia/0001-derive-trademark-status.md).
- **Filing date:** result lists only carry `FechaRecepcion`, the date IMPI received the application. `FechaPresentacion`, the filing date, is only in the case file and can be days earlier.
- **Year:** `AnoSolicitud` is a series identifier, such as 1900 or 1985, not the filing year. Some records have none and cannot be looked up.
- **Numbers repeat:** the same `expediente` or `registro` can belong to a trademark and to a slogan.
- **Phonetic search:** appears to stop at 1000 results.
- **Old classes:** numbers above 45 are national classes from before the Nice system.
- **Missing files:** the file host answers 403 with XML when a file does not exist.
