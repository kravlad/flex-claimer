"""Browser checks of the translation language picker: what it offers, how it names it, and how the choice is kept; build
dist/index.html before running this file."""
import json
import unittest

from playwright.sync_api import expect

from helpers.browser import STORAGE_KEY, URL
from helpers.empty_start import EmptyStartTestCase

# The names of the offered languages in the order the picker shows them, by interface language.
NAMES = {
    'en': ['Arabic', 'Bangla', 'Bulgarian', 'Chinese', 'Croatian', 'Czech', 'Danish', 'Dutch', 'Finnish', 'French',
           'German', 'Greek', 'Hebrew', 'Hindi', 'Hungarian', 'Indonesian', 'Italian', 'Japanese', 'Kannada', 'Korean',
           'Lithuanian', 'Marathi', 'Norwegian', 'Polish', 'Portuguese', 'Romanian', 'Russian', 'Slovak', 'Slovenian',
           'Spanish', 'Swedish', 'Tamil', 'Telugu', 'Thai', 'Traditional Chinese', 'Turkish', 'Ukrainian', 'Vietnamese'],
    'ru': ['Арабский', 'Бенгальский', 'Болгарский', 'Венгерский', 'Вьетнамский', 'Греческий', 'Датский', 'Иврит',
           'Индонезийский', 'Испанский', 'Итальянский', 'Каннада', 'Китайский', 'Китайский, традиционное письмо',
           'Корейский', 'Литовский', 'Маратхи', 'Немецкий', 'Нидерландский', 'Норвежский', 'Польский', 'Португальский',
           'Румынский', 'Русский', 'Словацкий', 'Словенский', 'Тайский', 'Тамильский', 'Телугу', 'Турецкий',
           'Украинский', 'Финский', 'Французский', 'Хинди', 'Хорватский', 'Чешский', 'Шведский', 'Японский'],
}


class TranslationLanguageTests(EmptyStartTestCase):
    """The choice of the translation language."""

    def picker(self):
        """The picker of the translation language."""
        return self.page.locator('#translationLanguage')

    def test_the_picker_offers_38_languages_and_starts_with_russian(self):
        """Without a stored choice Russian is chosen, and English is not offered, as the email is already in it."""
        self.open_fresh()
        self.assertEqual(self.picker().input_value(), 'ru')
        codes = self.picker().locator('option').evaluate_all('options => options.map(option => option.value)')
        self.assertEqual(len(set(codes)), 38)
        self.assertNotIn('en', codes)

    def test_the_languages_are_named_and_sorted_in_the_interface_language(self):
        """The names and their order follow a switch of the interface language, and the chosen language stays chosen."""
        self.open_fresh()
        for language, label in {'en': 'Translation language', 'ru': 'Язык перевода'}.items():
            with self.subTest(language):
                self.page.locator('#language').select_option(language)
                self.assertEqual(self.picker().locator('option').all_text_contents(), NAMES[language])
                self.assertEqual(self.picker().input_value(), 'ru')
                self.assertEqual(self.page.get_by_label(label, exact=True).get_attribute('id'), 'translationLanguage')

    def stored(self):
        """The stored preferences."""
        return json.loads(self.storage(self.page)[STORAGE_KEY])

    def test_the_choice_is_stored_and_kept_after_a_reload_apart_from_the_interface_language(self):
        """Neither language changes the other, in the page or after a reload, and the choice makes no draft."""
        self.open_fresh()
        self.picker().select_option('es')
        self.assertEqual((self.stored()['translationLanguage'], self.stored()['language']), ('es', 'en'))
        self.page.wait_for_timeout(300)
        self.assertEqual(self.page.evaluate('location.href'), URL)
        self.assertFalse(self.page.locator('#clearDraft').is_visible())
        self.page.locator('#language').select_option('ru')
        self.assertEqual(self.picker().input_value(), 'es')
        self.page.reload()
        self.assertEqual(self.picker().input_value(), 'es')
        self.assertEqual(self.page.locator('#language').input_value(), 'ru')
        self.assertEqual(self.picker().locator('option:checked').inner_text(), 'Испанский')

    def test_nothing_is_stored_before_a_choice(self):
        """An opened page stores nothing, and other preferences are stored without a translation language."""
        self.open_fresh()
        self.assertEqual(self.storage(self.page), {})
        self.page.locator('#language').select_option('ru')
        self.assertNotIn('translationLanguage', self.stored())

    def test_a_stored_code_that_is_not_offered_falls_back_to_russian(self):
        """English and an unknown code are not offered, so the default is chosen and the page works."""
        for code in ['en', 'xx', 5]:
            with self.subTest(code):
                self.open_fresh({'translationLanguage': code})
                self.assertEqual(self.picker().input_value(), 'ru')

    def test_a_share_link_does_not_carry_the_translation_language(self):
        """The same draft has the same address and state in any translation language, and opens in the reader's own."""
        self.open_fresh()
        self.page.locator('#body').fill('Hello')
        state = self.address_state()
        address = self.page.evaluate('location.href')
        self.picker().select_option('es')
        self.page.wait_for_timeout(300)
        self.assertEqual(self.address_state(), state)
        self.assertEqual(self.page.evaluate('location.href'), address)
        self.open_fresh({'translationLanguage': 'de'}, address)
        expect(self.page.locator('#body')).to_have_value('Hello')
        self.assertEqual(self.picker().input_value(), 'de')

    def test_the_machine_view_still_shows_the_email(self):
        """An agent link shows the email of the draft and none of the controls."""
        address = self.make_link({'email': {'to': ['a@example.com'], 'subject': 'Late', 'body': 'Hello'}})
        self.open_fresh({'translationLanguage': 'es'}, address.replace('#', '?view=json#'))
        shown = self.page.wait_for_function("() => document.body.innerText.includes('Hello') && document.body.innerText")
        email = json.loads(shown.json_value())
        self.assertEqual((email['subject'], email['body']), ('Late', 'Hello'))
        self.assertEqual(self.picker().count(), 0)

    def test_the_top_of_the_page_fits_every_width_in_both_languages(self):
        """With the longest name chosen nothing overflows, the brand stays on one line and both labels are readable."""
        for language in ['en', 'ru']:
            self.open_fresh({'language': language, 'translationLanguage': 'zh-Hant'})
            for width in [320, 375, 600, 800, 801, 1200]:
                with self.subTest(language, width=width):
                    self.page.set_viewport_size({'width': width, 'height': 900})
                    overflow = 'document.documentElement.scrollWidth - document.documentElement.clientWidth'
                    self.assertEqual(self.page.evaluate(overflow), 0)
                    self.assertEqual(self.page.locator('.brand').bounding_box()['height'], 35)
                    for picker in ['translationLanguage', 'language']:
                        self.assertGreaterEqual(self.page.locator(f'#{picker}').bounding_box()['height'], 36)
                        self.assertTrue(self.page.locator(f'label[for="{picker}"]').is_visible())

    def test_above_800px_the_tagline_shows_and_up_to_1000px_the_pickers_are_below_it(self):
        """The pickers leave the first row instead of hiding the tagline, and the page does not scroll sideways."""
        for language in ['en', 'ru']:
            self.open_fresh({'language': language, 'translationLanguage': 'zh-Hant'})
            for width in [800, 801, 900, 1000]:
                with self.subTest(language, width=width):
                    self.page.set_viewport_size({'width': width, 'height': 900})
                    self.assertEqual(self.page.locator('.brand span:last-child').is_visible(), width > 800)
                    overflow = 'document.documentElement.scrollWidth - document.documentElement.clientWidth'
                    self.assertEqual(self.page.evaluate(overflow), 0)
                    if width > 800:
                        brand = self.page.locator('.brand').bounding_box()
                        pickers = self.page.locator('.language-pickers').bounding_box()
                        self.assertGreaterEqual(pickers['y'], brand['y'] + brand['height'])


if __name__ == '__main__':
    unittest.main()
