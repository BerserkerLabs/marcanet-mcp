<div align="center">

<img src="assets/banner.svg" alt="marcanet-mcp" width="100%">

**Consulta marcas en México desde tu asistente de IA: riesgo de conflicto, estatus, logotipos y expedientes.**

[![npm](https://img.shields.io/npm/v/@berserkerlabs/marcanet-mcp?logo=npm&color=cb3837)](https://www.npmjs.com/package/@berserkerlabs/marcanet-mcp) [![CI](https://github.com/BerserkerLabs/marcanet-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/BerserkerLabs/marcanet-mcp/actions/workflows/ci.yml) [![Licencia: Apache 2.0 + Commons Clause](https://img.shields.io/badge/licencia-Apache_2.0_%2B_Commons_Clause-blue.svg)](LICENSE) ![Node.js 20+](https://img.shields.io/badge/node-20%2B-339933?logo=nodedotjs&logoColor=white) ![MCP](https://img.shields.io/badge/MCP-servidor-8b5cf6)

**Español** · [English](README.en.md)

[Instalación](#-instalación) · [Uso](#-uso) · [Herramientas](#-herramientas) · [Resultados](#-cómo-leer-los-resultados) · [Límites](#-límites)

</div>

---

Servidor [MCP](https://modelcontextprotocol.io) para [Marcanet 2.0](https://marcanet2.impi.gob.mx), el buscador público de marcas del Instituto Mexicano de la Propiedad Industrial (IMPI). Pregunta con tus palabras; el asistente elige las clases, busca y te explica los conflictos.

Creado por [Berserker Labs](https://berserkerlabs.dev), estudio de software a la medida en Guadalajara, México.

> [!IMPORTANT]
> Proyecto independiente, sin afiliación con el IMPI. Los resultados no son asesoría legal, y los términos del sitio limitan sus materiales al uso personal y no comercial. Lee el [aviso legal](DISCLAIMER.md#español).

## 🚀 Instalación

Necesitas [Node.js 20 o posterior](https://nodejs.org). Ejecuta el comando de tu cliente:

**Claude Code**

```bash
claude mcp add --scope user marcanet -- npx -y @berserkerlabs/marcanet-mcp
```

**Codex**

```bash
codex mcp add marcanet -- npx -y @berserkerlabs/marcanet-mcp
```

**Gemini CLI**

```bash
gemini mcp add --scope user marcanet npx -- -y @berserkerlabs/marcanet-mcp
```

<details>
<summary><b>Otros clientes</b> (configuración JSON)</summary>

<br>

Muchos clientes que ejecutan servidores MCP locales (stdio) aceptan este formato:

```json
{
  "mcpServers": {
    "marcanet": {
      "command": "npx",
      "args": ["-y", "@berserkerlabs/marcanet-mcp"]
    }
  }
}
```

Los clientes que solo aceptan servidores remotos no pueden usarlo, porque se ejecuta en tu computadora.

</details>

<details>
<summary><b>Con pnpm, Bun o Deno</b></summary>

<br>

En los comandos de Claude Code y Codex, cambia `npx -y @berserkerlabs/marcanet-mcp` por el de tu herramienta:

| Herramienta | Comando | ¿Necesita Node.js? |
| --- | --- | --- |
| pnpm | `pnpm dlx @berserkerlabs/marcanet-mcp` | Sí |
| Bun | `bunx @berserkerlabs/marcanet-mcp` | No |

En Gemini CLI, los guiones van después del programa: `gemini mcp add --scope user marcanet bunx -- @berserkerlabs/marcanet-mcp`.

Deno 2 tampoco necesita Node.js, pero pide permisos explícitos. Por ejemplo, en Claude Code:

```bash
claude mcp add --scope user marcanet -- deno run --allow-net=marcanet2.impi.gob.mx --allow-env=HOME,MARCANET_DOWNLOAD_DIR --allow-sys=homedir --allow-read --allow-write npm:@berserkerlabs/marcanet-mcp
```

Solo se conecta al sitio de Marcanet. Lee las imágenes que quieras buscar y guarda los archivos que descargues. Deno puede tardar 24 horas en aceptar una versión recién publicada.

</details>

Abre una sesión nueva y prueba la primera pregunta de abajo.

## 💬 Uso

| Pregunta | Qué obtienes |
| --- | --- |
| "¿Qué riesgo tiene registrar *Luna Azul* para mi restaurante?" | Clases, riesgo y conflictos |
| "¿Puedo registrar el nombre de este proyecto?" | Lo mismo, con las clases deducidas de tu proyecto |
| "¿Cuál es el estatus del registro 46460?" | Estatus calculado, expediente y enlace a los documentos |
| "Compara estas dos marcas" | Comparación lado a lado, con logotipos |
| "Busca logotipos parecidos a `~/logo.png`" | Logotipos similares (**sube la imagen al IMPI**) |
| "Exporta esos resultados a Excel" | Un archivo en tu computadora |

No necesitas saber la clase de Niza:

```mermaid
flowchart LR
    A["Tu pregunta<br/>y tu proyecto"] --> B["El asistente deduce<br/>qué vendes"]
    B --> C["suggest_nice_classes"]
    C --> D["check_trademark_<br/>availability"]
    D --> E["Riesgo, conflictos,<br/>documentos, próximos pasos"]
```

El servidor no puede ver tu proyecto; el asistente sí. Debe decirte qué clases asumió.

## 🧰 Herramientas

| Revisar | |
| --- | --- |
| `check_trademark_availability` | Riesgo de conflicto de un nombre, por clase de Niza |
| `get_trademark_status` | Estatus y expediente, por número de expediente o de registro |
| `compare_trademarks` | De dos a cinco marcas lado a lado, con logotipos |

<details>
<summary><b>Búsquedas</b>: simple, fonética, figurativa y especializada</summary>

<br>

| Herramienta | Para qué sirve |
| --- | --- |
| `search_simple` | Texto en los campos que elijas (nombre, titular, productos...), con sinónimos y nombres de personas similares |
| `search_phonetic` | Nombres que suenan parecido |
| `search_figurative` | Logotipos parecidos a una imagen local. **Sube la imagen al IMPI** |
| `search_specialized` | Condiciones Y/O anidadas, con una condición fonética y una de imagen opcionales |
| `list_search_fields` | Campos, comparaciones y valores de las listas |

</details>

<details>
<summary><b>Clases de Niza</b>: sugerencias, descripciones y clases relacionadas</summary>

<br>

| Herramienta | Para qué sirve |
| --- | --- |
| `suggest_nice_classes` | Ordena las clases para un producto a partir de términos cortos en español |
| `search_nice_indications` | Recorre los productos y servicios que acepta el IMPI |
| `get_nice_class`, `get_related_classes` | Descripción de una clase y clases relacionadas |
| `get_nice_modifications` | Cambios entre las versiones anuales de Niza |

</details>

<details>
<summary><b>Archivos y otros datos</b>: Excel, PDF, logotipos, sonidos y estadísticas</summary>

<br>

| Herramienta | Para qué sirve |
| --- | --- |
| `export_search_results` | Excel o PDF de cualquier búsqueda, hasta 1000 resultados |
| `export_trademark_file` | PDF con el resumen de un expediente |
| `get_trademark_logo` | Logotipo como imagen |
| `download_mark_file` | Sonido u otro archivo adjunto a una marca |
| `get_statistics` | Totales, años, medios de presentación, estados y países |
| `search_geographical_indications` | Denominaciones de origen e indicaciones geográficas |
| `get_usage_guide` | Le explica el servidor al asistente |

Los archivos se guardan en el argumento `outputDir`; si no, en `MARCANET_DOWNLOAD_DIR`; si no, en `~/Downloads/marcanet`. Nunca se sobrescribe un archivo existente.

</details>

El prompt `full_trademark_check` (nombre y, si quieres, producto) hace una revisión completa.

## 📊 Cómo leer los resultados

| Riesgo | Significado |
| --- | --- |
| 🔴 `HIGH` (alto) | Hay una marca idéntica o muy parecida, vigente o en trámite, en las clases consultadas |
| 🟡 `MEDIUM` (medio) | Coincidencias más débiles, solo en clases relacionadas, o búsqueda incompleta |
| 🟢 `LOW` (bajo) | No apareció un obstáculo evidente. **No significa que el nombre esté disponible** |

Si no se pudo verificar el estatus de una marca, cuenta como vigente. Sin clases, se buscan las 45 y obtienes el riesgo por clase, sin veredicto global.

<details>
<summary><b>Valores de estatus</b>, y por qué difieren de la etiqueta del IMPI</summary>

<br>

La etiqueta del IMPI puede confundir: muchas marcas registradas y vigentes aparecen "En trámite", y muchas vencidas como "Concedido". El servidor calcula el estatus con el número de registro, la fecha de vigencia y la etiqueta.

| Estatus | Significado |
| --- | --- |
| `REGISTERED_ACTIVE` | Registrada y sin vencer |
| `REGISTERED_GRACE_PERIOD` | Venció hace seis meses o menos; todavía se puede renovar (LFPPI, art. 237) |
| `EXPIRED` | Vencida, fuera del plazo de gracia |
| `APPLICATION_PENDING` | Solicitud que todavía no tiene registro |
| `CLOSED_WITHOUT_REGISTRATION` | Solicitud concluida sin registro |
| `UNKNOWN` | Datos faltantes o contradictorios |

`rawStatus` conserva la etiqueta del IMPI, y `needsManualCheck` señala lo que conviene confirmar en los documentos.

</details>

**Documentos del expediente.** Las marcas incluyen un `documentViewerUrl` que abre el visor del IMPI, donde puedes descargar la solicitud, los oficios, el título y las declaraciones de uso. El visor está protegido contra el acceso automatizado, por eso el enlace lo abres tú.

## 🚧 Límites

- No puede leer declaraciones de uso (LFPPI, art. 233), cancelaciones ni nulidades. Búscalas en los documentos del expediente.
- La revisión de disponibilidad solo compara nombres: no evalúa logotipos, marcas famosas en otras clases ni si el nombre es descriptivo.
- Los nombres comunes tienen más candidatos de los que verifica uno por uno. El reporte indica cuántos quedaron sin verificar.
- La búsqueda por logotipo devuelve coincidencias débiles; fíjate en `figurativeScore`.
- El IMPI parece limitar la búsqueda fonética a 1000 coincidencias. El reporte avisa cuando se alcanza ese límite.
- La API no es oficial y puede cambiar. Una falla se informa como error, nunca como "sin resultados".

## 🛠 Desarrollo

Para modificar el código o usarlo sin npm, clona el repositorio:

```bash
git clone https://github.com/BerserkerLabs/marcanet-mcp.git
cd marcanet-mcp
npm install
npm run build
claude mcp add --scope user marcanet -- node "$(pwd)/dist/index.js"
```

Verificaciones:

```bash
npm run typecheck
npm test
npm run build
npm run smoke
```

`npm test` funciona sin conexión. `npm run smoke` consulta al IMPI, así que úsalo con moderación. Se hacen como máximo tres solicitudes a la vez y las respuestas se guardan en caché cinco minutos.

Consulta también el [historial de cambios](CHANGELOG.md) y la [documentación interna](docs/README.md) (en inglés).

## 📄 Licencia

El código está disponible bajo [Apache 2.0 con la Commons Clause](LICENSE).

| Puedes | No puedes |
| --- | --- |
| Usarlo gratis, también dentro de una empresa | Venderlo tal cual o con cambios menores |
| Modificarlo y compartirlo gratis, conservando los créditos y el archivo [NOTICE](NOTICE) | Cobrar por alojarlo o por dar soporte relacionado con él |
| Crear y vender productos que aporten un valor propio sustancial | Asumir que esta licencia cubre los datos del IMPI |

Esto es un resumen; prevalece el texto de [LICENSE](LICENSE).

> [!WARNING]
> **Los datos del IMPI no están incluidos.** Los términos del sitio limitan sus materiales al uso personal y no comercial. Debes cumplir los requerimientos del IMPI y eres el único responsable de cualquier infracción. Lee [NOTICE](NOTICE) y el [aviso legal](DISCLAIMER.md#español).
