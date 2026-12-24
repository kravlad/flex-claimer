"""Browser checks of the email translation: its failures, the download of the translator and a change of the translation
language; build dist/index.html before running this file."""
import unittest

from playwright.sync_api import expect

from helpers.email_translation import FAILED, FAILED_RU, EmailTranslationTestCase


class EmailTranslationFailureTests(EmailTranslationTestCase):
    """What the page shows when the browser cannot translate."""

    def test_every_failure_points_to_google_translate_and_a_tap_tries_again(self):
        """The block closes, the button stays, and the message goes away at the next tap."""
        cases = {
            'no download without a tap': {'createError': 'NotAllowedError'},
            'a failed download': {'createError': 'NetworkError'},
            'a failed creation': {'createError': 'OperationError'},
            'a text that is too long': {'translateError': 'QuotaExceededError'},
            'a failed translation': {'translateError': 'UnknownError'},
        }
        for case, switches in cases.items():
            with self.subTest(case):
                self.open_email()
                self.translator.set(**switches)
                self.button().click()
                self.assert_closed(FAILED)
                expect(self.button()).to_be_enabled()
                self.translator.set(createError='', translateError='', holdTranslate=True)
                self.button().click()
                self.assert_updating()
                self.translator.release('Late')
                self.translator.release('Hello')
                self.assert_translation('[ru] Late', '[ru] Hello')

    def test_the_message_of_a_failure_goes_away_with_what_it_was_about(self):
        """Another translation language, an email that becomes blank and Clear drop it; a changed email keeps it."""
        changes = {
            'another language': lambda: self.page.locator('#translationLanguage').select_option('es'),
            'a blank email': lambda: self.write('', ' '),
            'Clear': lambda: self.page.locator('#clearDraft').click(),
        }
        for case, change in changes.items():
            with self.subTest(case):
                self.open_email(preferences={'language': 'ru'})
                self.translator.set(createError='NetworkError')
                self.button().click()
                self.assert_status(FAILED_RU)
                self.page.locator('#language').select_option('en')
                self.write('Later', 'Bye')
                self.assert_closed(FAILED)
                change()
                self.assert_closed()
                self.assertEqual(self.translator.state('creates'), ['en-ru'])


class EmailTranslationDownloadTests(EmailTranslationTestCase):
    """What the page shows while the browser downloads the translator."""

    def test_a_tap_while_the_translation_is_made_closes_the_block(self):
        """An abort is no failure, and what comes after closing opens nothing, also when the browser ignores the abort."""
        for ignore in [False, True]:
            for stage in ['creation', 'translation']:
                with self.subTest(stage, ignore_abort=ignore):
                    self.open_email()
                    self.translator.set(holdCreate=stage == 'creation', holdTranslate=True, ignoreAbort=ignore)
                    self.button().click()
                    if stage == 'translation':
                        self.translator.wait_until_held('Late')
                    self.assert_updating()
                    self.button().click()
                    self.assert_closed()
                    if stage == 'creation':
                        self.translator.progress(0.5)
                        self.assert_closed()
                        self.translator.finish_create()
                    else:
                        self.translator.release('Late')
                    self.page.wait_for_timeout(100)
                    self.assert_closed()
                    self.assertEqual(self.translator.sent_texts(), [] if stage == 'creation' else ['Late'])

    def test_the_status_shows_the_progress_of_the_download_in_the_interface_language(self):
        """Whole percents show until the translator is there; the text follows a switch of the interface language."""
        self.open_email()
        self.translator.set(holdCreate=True, holdTranslate=True)
        self.button().click()
        self.assert_updating()
        self.translator.progress(0)
        self.assert_status('Downloading the translator: 0%')
        self.translator.progress(0.378)
        self.assert_status('Downloading the translator: 37%')
        self.page.locator('#language').select_option('ru')
        self.assert_status('Загрузка переводчика: 37%')
        self.translator.progress(1)
        self.assert_status('Загрузка переводчика: 100%')
        self.page.locator('#language').select_option('en')
        self.assert_status('Downloading the translator: 100%')
        self.translator.finish_create()
        self.assert_status('Updating the translation…')
        self.assert_updating()
        self.translator.release('Late')
        self.translator.release('Hello')
        self.assert_translation('[ru] Late', '[ru] Hello')

    def test_an_email_changed_during_the_download_is_translated_as_it_is_then(self):
        """The changes neither interrupt the download nor hide its progress, and only the latest text is translated."""
        self.open_email()
        self.translator.set(holdCreate=True)
        self.button().click()
        self.translator.progress(0.5)
        self.write('Later', 'Bye')
        self.page.wait_for_timeout(700)
        self.assert_status('Downloading the translator: 50%')
        self.translator.finish_create()
        self.assert_translation('[ru] Later', '[ru] Bye')
        self.assertEqual(self.translator.state('creates'), ['en-ru'])
        self.assertEqual(self.translator.sent_texts(), ['Later', 'Bye'])


class EmailTranslationLanguageTests(EmailTranslationTestCase):
    """What a change of the translation language does to the email translation."""

    def choose_language(self, code):
        """Chooses the translation language."""
        self.page.locator('#translationLanguage').select_option(code)

    def test_an_open_block_changes_to_a_language_the_browser_has(self):
        """The old translation disappears at once, its translator is freed, and no tap is needed."""
        self.open_email(available=['en-es'])
        self.button().click()
        self.assert_translation('[ru] Late', '[ru] Hello')
        self.translator.set(holdTranslate=True)
        self.choose_language('es')
        self.assert_updating()
        self.translator.release('Late')
        self.translator.release('Hello')
        self.assert_translation('[es] Late', '[es] Hello')
        expect(self.page.locator('#translatedBody')).to_have_attribute('lang', 'es')
        self.assertEqual(self.translator.state('creates'), ['en-ru', 'en-es'])
        self.assertEqual(self.translator.state('destroyed'), ['en-ru'])

    def test_a_language_that_needs_a_download_closes_the_block(self):
        """No download starts without a tap on the button, also right after a tap elsewhere; the tap then starts it."""
        self.open_email()
        self.button().click()
        self.assert_translation('[ru] Late', '[ru] Hello')
        self.page.locator('#emailTranslation').click()
        self.choose_language('es')
        self.assert_closed()
        self.assertEqual(self.translator.state('creates'), ['en-ru'])
        self.assertEqual(self.translator.state('destroyed'), ['en-ru'])
        self.choose_language('ru')
        self.choose_language('es')
        self.page.wait_for_timeout(100)
        self.assert_closed()
        self.assertEqual(self.translator.state('creates'), ['en-ru'])
        self.button().click()
        self.assert_translation('[es] Late', '[es] Hello')

    def test_an_answer_for_an_older_language_never_replaces_a_newer_one(self):
        """The older translation is aborted; where the browser ignores that, its late answer is dropped."""
        for ignore in [False, True]:
            with self.subTest(ignore_abort=ignore):
                self.open_email('Late', '', available=['en-es'])
                self.translator.set(holdTranslate=True, ignoreAbort=ignore)
                self.button().click()
                self.translator.wait_until_held('Late')
                self.choose_language('es')
                self.page.wait_for_function('testTranslator.held.length === 2')
                self.translator.release('Late')
                self.assert_updating()
                self.translator.release('Late')
                self.assert_translation('[es] Late', '')

    def test_only_the_last_of_quick_language_changes_counts(self):
        """A language left before the browser answered whether it has it gets no translator."""
        self.open_email(available=['en-es', 'en-uk'])
        self.button().click()
        self.assert_translation('[ru] Late', '[ru] Hello')
        self.page.locator('#translationLanguage').evaluate('''picker => {
          for (const code of ['es', 'uk']) { picker.value = code; picker.dispatchEvent(new Event('change', {bubbles: true})); }
        }''')
        self.assert_translation('[uk] Late', '[uk] Hello')
        self.assertEqual(self.translator.state('creates'), ['en-ru', 'en-uk'])

    def test_a_language_changed_during_the_download_ends_the_download(self):
        """The browser is told to stop, which is no failure; the new language needs a tap for its own download."""
        self.open_email()
        self.translator.set(holdCreate=True)
        self.button().click()
        self.translator.progress(0.5)
        self.choose_language('es')
        self.assert_closed()
        self.assertEqual(self.translator.state('creates'), ['en-ru'])

    def test_a_language_the_browser_cannot_translate_to_is_a_failure_at_the_choice_and_at_a_tap(self):
        """The button stays, and the message points to the Google Translate link."""
        self.open_email()
        self.translator.make_unavailable('en-es')
        self.button().click()
        self.assert_translation('[ru] Late', '[ru] Hello')
        self.choose_language('es')
        self.assert_closed(FAILED)
        self.assertTrue(self.button().is_visible())
        self.button().click()
        self.assert_closed(FAILED)
        self.assertTrue(self.button().is_visible())


if __name__ == '__main__':
    unittest.main()
