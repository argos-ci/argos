const languageNames = new Intl.DisplayNames(["en"], {
  type: "language",
  fallback: "none",
});

/**
 * Label of a locale sent by the SDK: the language name followed by the tag
 * the user wrote, so that both "German" and "de" find it in the filters.
 * A tag the browser does not know is shown as is.
 */
export function getLocaleLabel(locale: string): string {
  try {
    const name = languageNames.of(locale);
    if (name && name.toLowerCase() !== locale.toLowerCase()) {
      return `${name} (${locale})`;
    }
  } catch {
    // Not a valid BCP 47 tag.
  }
  return locale;
}
