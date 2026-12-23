"""Browser checks of the details translation: its failures, the download of the translator, the email translation at the same
time and a narrow screen; build dist/index.html before running this file."""
import unittest

from playwright.sync_api import expect

from helpers.details_translation import DetailsTranslationTestCase
from helpers.email_translation import FAILED, UPDATING


class DetailsTranslationFailureTests(DetailsTranslationTestCase):
    """What the page shows when the browser cannot translate."""

    def test_every_failure_keeps_the_text_and_a_tap_tries_again(self):
        """The message points to the Google Translate link, the button stays, and the next tap drops the message."""
        cases = {
            'no download without a tap': {'createError': 'NotAllowedError'},
            'a failed download': {'createError': 'NetworkError'},
            'a failed creation': {'createError': 'OperationError'},
            'a text that is too long': {'translateError': 'QuotaExceededError'},
            'a failed translation': {'translateError': 'UnknownError'},
        }
        for case, switches in cases.items():
            with self.subTest(case):
                self.open_details()
                self.translator.set(**switches)
                self.details_button().click()
                self.assert_details('Опоздал', FAILED)
                self.assertEqual(self.email()[1], 'At DAX5: Опоздал. Ann')
                expect(self.restore_button()).to_be_hidden()
                expect(self.details_button()).to_be_enabled()
                self.translator.set(createError='', translateError='')
                self.start('translation')
                self.answer('translation')
                self.assert_details('[en] Опоздал')

    def test_a_language_the_browser_cannot_translate_from_is_a_failure(self):
        """The controls stay, and another language works."""
        self.open_details()
        self.translator.make_unavailable('ru-en')
        self.details_button().click()
        self.assert_details('Опоздал', FAILED)
        self.page.locator('#translationLanguage').select_option('uk')
        self.details_button().click()
        self.assert_details('[en] Опоздал')

    def test_the_message_of_a_failure_goes_away_with_what_it_was_about(self):
        """Another translation language, a blank field and Clear drop it; changed details keep it."""
        changes = {
            'another language': lambda: self.page.locator('#translationLanguage').select_option('es'),
            'blank details': lambda: self.field().fill(' '),
            'Clear': lambda: self.page.locator('#clearDraft').click(),
        }
        for case, change in changes.items():
            with self.subTest(case):
                self.open_details(preferences={'language': 'ru'})
                self.translator.set(createError='NetworkError')
                self.details_button().click()
                self.assert_details_status('Перевести на странице не удалось. Воспользуйся кнопкой «Открыть в Google Translate».')
                self.page.locator('#language').select_option('en')
                self.field().fill('Опоздал на час')
                self.assert_details_status(FAILED)
                change()
                self.assert_details_status('')


class DetailsTranslationDownloadTests(DetailsTranslationTestCase):
    """What the page shows while the browser downloads the translator."""

    def test_the_status_shows_the_progress_of_the_download_in_the_interface_language(self):
        """Whole percents show until the translator is there; the text follows a switch of the interface language."""
        self.open_details()
        self.start('creation')
        self.translator.progress(0.378)
        self.assert_details_status('Downloading the translator: 37%')
        self.page.locator('#language').select_option('ru')
        self.assert_details_status('Загрузка переводчика: 37%')
        self.translator.progress(1)
        self.assert_details_status('Загрузка переводчика: 100%')
        self.answer('creation')
        self.assert_details('Опоздал', 'Перевод обновляется…')
        self.answer('translation')
        self.assert_details('[en] Опоздал')
        expect(self.restore_button()).to_have_text('Вернуть исходный текст')
        expect(self.details_button()).to_have_text('Перевести на английский')


class BothTranslationsTests(DetailsTranslationTestCase):
    """The email translation and the details translation at the same time."""

    def open_both(self):
        """Opens a fresh page and holds the translations of the email and of the details."""
        self.open_details()
        self.translator.set(holdTranslate=True)
        self.button().click()
        self.translator.wait_until_held('Late')
        self.details_button().click()
        self.translator.wait_until_held('Опоздал')
        self.assert_status(UPDATING)
        self.assert_details_status(UPDATING)

    def test_what_ends_one_translation_leaves_the_other(self):
        """A closed or a failed email translation does not touch the details translation, nor a failed one the email's."""
        ends = {
            'the email is closed': (lambda: self.button().click(), '', UPDATING),
            'the email fails': (lambda: self.translator.release('Late', 'UnknownError'), FAILED, UPDATING),
            'the details fail': (lambda: self.translator.release('Опоздал', 'UnknownError'), UPDATING, FAILED),
        }
        for case, (end, email_status, details_status) in ends.items():
            with self.subTest(case):
                self.open_both()
                end()
                self.assert_status(email_status)
                self.assert_details('Опоздал', details_status)
                if details_status == FAILED:
                    self.translator.release('Late')
                    self.translator.release('At DAX5: Опоздал. Ann')
                    self.assert_translation('[ru] Late', '[ru] At DAX5: Опоздал. Ann')
                    self.assert_details_status(FAILED)
                else:
                    self.translator.release('Опоздал')
                    self.assert_details('[en] Опоздал')
                    self.assert_closed(email_status)

    def test_an_open_email_translation_follows_the_translated_details(self):
        """The email changed with the details, so it is translated again."""
        self.open_both()
        self.translator.release('Опоздал')
        self.assert_details('[en] Опоздал')
        self.assert_updating()
        self.translator.set(holdTranslate=False)
        self.assert_translation('[ru] Late', '[ru] At DAX5: [en] Опоздал. Ann')


class DetailsTranslationLayoutTests(DetailsTranslationTestCase):
    """How the controls fit the page."""

    def test_the_russian_controls_fit_a_narrow_screen(self):
        """At 320 px nothing overflows in any state, and the buttons are tall enough to tap."""
        self.open_details(preferences={'language': 'ru'})
        self.page.set_viewport_size({'width': 320, 'height': 700})
        self.details_button().click()
        self.assert_details('[en] Опоздал')
        self.translator.set(createError='NetworkError')
        self.details_button().click()
        self.assert_details_status('Перевести на странице не удалось. Воспользуйся кнопкой «Открыть в Google Translate».')
        self.assertEqual(self.page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth'), 0)
        field = self.field().bounding_box()
        for button in [self.details_button(), self.restore_button()]:
            box = button.bounding_box()
            self.assertGreaterEqual(box['height'], 36)
            self.assertLessEqual(box['x'] + box['width'], field['x'] + field['width'])


if __name__ == '__main__':
    unittest.main()
