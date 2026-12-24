# Translation by the browser, with a Google Translate link everywhere

Drivers who do not read English well need to check the English email and to write the
details in their own language. The page stays static, so it translates with the
browser's Translator API where the browser has one, and always offers a link that opens
the text in Google Translate. The API alone would leave out Safari, Firefox and every
iPhone; the link alone would send every driver away from the page.

## Considered Options

- Google Translate link only: works everywhere, but the driver has to copy a details
  translation back by hand.
- Translations of the built-in templates shipped with the app: work offline everywhere,
  but cover neither manual edits, nor the details, nor own templates.
- A free translation service without a key (MyMemory): 500 bytes per request, 5,000
  characters a day, and its terms say that submitted text is stored long-term.
- A paid translation API: a static page cannot keep its key secret.
- A language model run by the page: a large download, and iPhones have too little memory
  for the better models (#2, #3).
- The Google Translate website widget: closed to new sites.

## Consequences

- The Google Translate link hands the text to Google, only when the driver opens it and
  without the driver's name, as in share links.
- Its address parameters are not documented by Google and may change. Whether the link
  opens the installed app or the website is up to the phone.
- On-page translation downloads a language model on first use, and its controls are
  hidden where the browser has no Translator API.
- The languages offered are a setting, by default all that the browser API supports.
