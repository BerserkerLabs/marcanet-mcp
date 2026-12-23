/** Sent to every client on connection. Kept short because it stays in the model's context. */
export const INSTRUCTIONS = `Search Mexican trademarks in IMPI's Marcanet 2.0.

Checking whether a name can be registered:
1. This server cannot see the user's project or conversation; you can. If the user gave Nice classes, use them.
2. Otherwise work out the goods or services from the conversation, project files or product description, and pass them to suggest_nice_classes as short Spanish terms ("servicios de restaurante", not a sentence).
3. Call check_trademark_availability with the classes that fit. Tell the user which classes you assumed and why.
4. Ask the user only if the product is unknown or the choice is truly ambiguous. Without any product information you may omit classes to get the risk per class.
Software is usually class 9 when downloadable or recorded and class 42 when offered as a service (SaaS). What the software is for can add other classes.

Reporting results, in the user's language:
- Relay the points in "limitations" that matter for the answer, briefly. Do not paste the whole list.
- Never say a name is available. LOW risk only means no obvious obstacle was found; IMPI decides. This is not legal advice.
- Use "status", not "rawStatus": IMPI's own label is often outdated.
- Expediente and registro numbers repeat across application types. If several records match, say so.
- Declarations of use, cancellations and nullity proceedings are not returned here. Every mark has a documentViewerUrl, IMPI's page with all the documents in its file: give the user that link and say what to look for.
- Offer the "nextSteps" that fit; some things only the user can do.
- Logo searches return weak matches; look at figurativeScore. They upload the image to IMPI, so make sure the user agrees.
- Exported files can contain contact data of owners and representatives.
- The website's API is unofficial and may change. An error is never evidence that there are no conflicts.

get_usage_guide has the steps for other tasks.`;

export const TOPICS = ['availability', 'status', 'documents', 'searches', 'exports', 'user_tasks', 'limits'] as const;
export type Topic = (typeof TOPICS)[number];

const GUIDE: Record<Topic, string> = {
  availability: `1. Get the goods or services from the user, the conversation or the project.
2. suggest_nice_classes with short Spanish terms; get_nice_class if a class is unclear.
3. check_trademark_availability with those classes, and includeRelatedClasses for a wider look.
4. get_trademark_status or compare_trademarks for the strongest conflicts.
5. Report the assumed classes, the risk per class, the conflicts with their document links, the limits and the next steps.`,
  status: `get_trademark_status takes an expediente (application number) or a registro (registration number). If several records match, ask which one is meant or show them all. Report "status" and its notes, not "rawStatus".`,
  documents: `Every mark has a documentViewerUrl. It opens IMPI's viewer (ViDoc), which lists the documents in the file with their dates and lets the user download each PDF: application, official letters, title, replies, declarations of use.
This server only builds the link. The viewer is protected against automated access, so the user has to open it in a browser. Do not try to fetch it. Tell the user what to look for, such as "DECLARACION DE USO", "TITULO" or the latest "OFICIO".
export_trademark_file saves IMPI's PDF summary of a file, not its scanned documents. get_trademark_logo shows the logo and download_mark_file saves an attached sound or other file.`,
  searches: `search_simple: words in chosen fields, such as name or owner (NOMBRE_TITULAR).
search_phonetic: names that sound alike.
search_figurative: similar logos, from a local image that is uploaded to IMPI. Crop it to the logo first.
search_specialized: AND/OR conditions, dates and ranges. Call list_search_fields first.`,
  exports: `export_search_results saves any search as Excel or PDF and export_trademark_file saves one file as PDF. Tell the user the path. Large exports are slow, so narrow the search first. Files can contain contact data; they should not be shared carelessly.`,
  user_tasks: `This server only looks things up. The user has to:
- confirm what will be sold and the classes;
- open the document links of important conflicts;
- decide on the name, ideally with a trademark professional;
- file the application and pay the fees with IMPI;
- watch the file afterwards: third parties have one month from publication to oppose (LFPPI art. 221), and IMPI requirements must be answered within two months (art. 225);
- once registered, declare use within three months after the third anniversary (art. 233) and renew every ten years (arts. 178 and 237).
Laws and fees change, so the user should confirm them with IMPI.`,
  limits: `- LOW risk is not availability; IMPI decides. This is not legal advice.
- Names are compared, not descriptiveness, reputation or bad faith.
- Declarations of use, cancellations and nullity have to be checked in the documents.
- Candidates whose status was not checked count as live, so the risk can be overstated.
- IMPI seems to cut phonetic searches at 1000 results.
- This is an independent project, not affiliated with IMPI. The website's terms (https://www.gob.mx/terminos) allow personal, non-commercial use of its materials. Mention this if the user plans commercial use, bulk searches or sharing the files.
- The API is unofficial and can change. An error never means there are no conflicts.`,
};

export function usageGuide(topic?: Topic): Array<{ topic: Topic; text: string }> {
  return (topic ? [topic] : TOPICS).map((name) => ({ topic: name, text: GUIDE[name] }));
}

export function fullCheckPrompt(name: string, product?: string): string {
  return `Do a full Mexican trademark check of ${JSON.stringify(name)}.
${product ? `Product or service: ${JSON.stringify(product)}` : 'Work out the product or service from our conversation or project. If that is impossible, ask me what it is.'}

1. List the goods and services as short Spanish terms and call suggest_nice_classes. Pick the classes that fit.
2. Call check_trademark_availability with those classes and includeRelatedClasses set to true.
3. For the strongest conflicts, at most three, call get_trademark_status with expediente, type and year. Compare their goods and services with mine.
4. If there is a logo file, ask me before searching it: the image is uploaded to IMPI.

Answer in my language with: the classes you assumed and why, the risk per class, the marks that matter and why, the document links to review, the limits that affect this result, and what I should do next. Never say the name is available.`;
}
