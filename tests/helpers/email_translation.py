"""The test case that the browser test files of the email translation share."""
from playwright.sync_api import expect

from helpers.browser import URL
from helpers.empty_start import EmptyStartTestCase
from helpers.translator import FakeTranslator

# What the status says while a translation is made and after a failure.
UPDATING = 'Updating the translation…'
FAILED = 'On-page translation is unavailable. Use “Open in Google Translate”.'
FAILED_RU = 'Перевести на странице не удалось. Воспользуйся кнопкой «Открыть в Google Translate».'


class EmailTranslationTestCase(EmptyStartTestCase):
    """The actions and checks of the email translation tests; it holds no tests."""

    def open_translating(self, preferences=None, address=URL, available=()):
        """Opens a fresh page in a browser with the fake Translator API, which is then self.translator."""
        self.page = self.new_page(preferences)
        self.translator = FakeTranslator(self.page, available)
        self.open_link(self.page, address)

    def write(self, subject, body):
        """Writes the email by hand."""
        self.page.locator('#subject').fill(subject)
        self.page.locator('#body').fill(body)

    def open_email(self, subject='Late', body='Hello', **options):
        """Opens a fresh translating page (see open_translating) with an email written by hand."""
        self.open_translating(**options)
        self.write(subject, body)

    def button(self):
        """The button that opens and closes the email translation."""
        return self.page.locator('#showTranslation')

    def block(self):
        """The block with the email translation."""
        return self.page.locator('#emailTranslation')

    def assert_status(self, text):
        """Waits until the status of the email translation is the text."""
        expect(self.page.locator('#emailTranslationStatus')).to_have_text(text)

    def assert_translation(self, subject, body):
        """Waits until the block shows exactly this translation, with no status."""
        for name, text in {'translatedSubject': subject, 'translatedBody': body}.items():
            element = self.page.locator(f'#{name}')
            self.page.wait_for_function('([id, text]) => document.getElementById(id).textContent === text', arg=[name, text],
                                        timeout=5000)
            expect(element).to_have_css('visibility', 'visible')
        expect(self.block()).to_be_visible()
        self.assert_status('')

    def assert_updating(self):
        """Asserts that no translation is visible right now and that the status says it is being updated."""
        self.assertEqual(self.page.locator('#emailTranslationStatus').inner_text(), UPDATING)
        for name in ['translatedSubject', 'translatedBody']:
            self.assertFalse(self.shown(name), name)

    def shown(self, name):
        """Whether the driver sees text in the element."""
        element = self.page.locator(f'#{name}')
        return element.is_visible() and bool(element.inner_text().strip())

    def assert_closed(self, status=''):
        """Waits until the block is closed, with the given status, and asserts that the button offers to open it."""
        expect(self.block()).to_be_hidden()
        self.assert_status(status)
        expect(self.button()).to_have_text('Show translation')
        expect(self.button()).to_have_attribute('aria-expanded', 'false')
