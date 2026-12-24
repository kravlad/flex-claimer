"""The fake Translator API of the browser that the browser test files of the on-page translation share."""
import json

# Installs the fake as window.Translator, with its state in window.testTranslator, which the methods of FakeTranslator
# read and change. A pair is "<source>-<target>".
INSTALL = '''available => {
  // The browser rejects with a DOMException, which callers can tell apart only by its name.
  const error = name => new DOMException('Fake ' + name, name);
  const fake = window.testTranslator = {
    available: new Set(available), unavailable: new Set(), createError: '', translateError: '', ignoreAbort: false,
    holdCreate: false, holdTranslate: false, creates: [], sent: [], destroyed: [], heldCreate: undefined, held: [],
  };
  // Rejects a held call when its signal aborts, unless the browser is told to ignore that.
  const rejectOnAbort = (signal, reject) => signal?.addEventListener('abort', () => fake.ignoreAbort || reject(error('AbortError')));
  window.Translator = class {
    // A pair made unavailable stays so even when it is also in available; any other pair needs a download.
    static async availability({sourceLanguage, targetLanguage}) {
      const pair = `${sourceLanguage}-${targetLanguage}`;
      return fake.unavailable.has(pair) ? 'unavailable' : fake.available.has(pair) ? 'available' : 'downloadable';
    }
    // Records the pair also when it then refuses it; a download without the driver's tap is refused, as in Chrome.
    static async create({sourceLanguage, targetLanguage, signal, monitor}) {
      const pair = `${sourceLanguage}-${targetLanguage}`, target = new EventTarget();
      fake.creates.push(pair);
      signal?.throwIfAborted();
      if (fake.unavailable.has(pair)) throw error('NotSupportedError');
      if (!fake.available.has(pair) && !navigator.userActivation.isActive) throw error('NotAllowedError');
      monitor?.(target);
      if (fake.holdCreate) await new Promise((resolve, reject) => {
        fake.heldCreate = {resolve, reject: name => reject(error(name)),
          progress: loaded => target.dispatchEvent(Object.assign(new Event('downloadprogress'), {loaded, total: 1}))};
        rejectOnAbort(signal, reject);
      });
      if (fake.createError) throw error(fake.createError);
      fake.available.add(pair);
      const translator = new Translator();
      translator.pair = pair;
      // Aborting the signal of a created translator destroys it, as in the browser.
      signal?.addEventListener('abort', () => { translator.gone = true; fake.destroyed.push(pair); });
      return translator;
    }
    // Records the text also when it then rejects it; the switches are read at the call, not when a held one is answered.
    async translate(text, {signal} = {}) {
      fake.sent.push([this.pair, text]);
      if (this.gone) throw error('InvalidStateError');
      signal?.throwIfAborted();
      if (fake.translateError) throw error(fake.translateError);
      const answer = `[${this.pair.split('-').slice(1).join('-')}] ${text}`;
      if (!fake.holdTranslate) return answer;
      return new Promise((resolve, reject) => {
        fake.held.push({text, resolve: () => resolve(answer), reject: name => reject(error(name))});
        rejectOnAbort(signal, reject);
      });
    }
  };
}'''


class FakeTranslator:
    """Gives one page a Translator API that behaves as Chrome's does, from the next load of the page on.

    A pair of languages, written "en-ru", needs a download, and so the driver's tap (NotAllowedError without one), until
    it is in available or a translator of it was created. The translation of a text is "[<target language>] <text>". A
    held creation or translation waits, so a test can look at the page meanwhile; aborting its signal rejects it, unless
    ignore_abort() was called. A reload of the page brings the state of the start back."""

    def __init__(self, page, available=()):
        """Installs the fake before the page loads; available holds the pairs that need no download."""
        self.page = page
        page.add_init_script(f'({INSTALL})({json.dumps(list(available))})')

    def state(self, name):
        """A record of the fake: creates (pairs), sent ([pair, text] of each translate call) or destroyed (pairs)."""
        return self.page.evaluate('name => testTranslator[name]', name)

    def sent_texts(self):
        """The texts of every translate call, in order."""
        return [text for _, text in self.state('sent')]

    def set(self, **values):
        """Sets switches of the fake: holdCreate, holdTranslate, ignoreAbort (booleans), createError and translateError
        (the name of the DOMException every next call rejects with, '' for none)."""
        self.page.evaluate('values => Object.assign(testTranslator, values)', values)

    def make_unavailable(self, pair):
        """Makes the pair one the browser cannot translate."""
        self.page.evaluate('pair => testTranslator.unavailable.add(pair)', pair)

    def progress(self, loaded):
        """Reports the downloaded fraction (0 to 1) of the held creation."""
        self.page.evaluate('loaded => testTranslator.heldCreate.progress(loaded)', loaded)

    def finish_create(self, error=None):
        """Ends the held creation: with a translator, or with the DOMException named error."""
        self.page.evaluate('error => error ? testTranslator.heldCreate.reject(error) : testTranslator.heldCreate.resolve()', error)

    def wait_until_held(self, text):
        """Waits until the translation of the text is held."""
        self.page.wait_for_function('text => testTranslator.held.some(call => call.text === text)', arg=text)

    def release(self, text, error=None):
        """Answers the oldest held translation of the text, or rejects it with the DOMException named error."""
        self.wait_until_held(text)
        self.page.evaluate('''([text, error]) => {
          const [call] = testTranslator.held.splice(testTranslator.held.findIndex(held => held.text === text), 1);
          if (error) call.reject(error); else call.resolve();
        }''', [text, error])
