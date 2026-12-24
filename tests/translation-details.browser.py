"""Browser checks of the details translation: translating "What happened" to English, its buttons and the original text;
build dist/index.html before running this file."""
import json
import unittest

from playwright.sync_api import expect

from helpers.details_translation import DetailsTranslationTestCase
from helpers.email_translation import FAILED, UPDATING


class DetailsTranslationTests(DetailsTranslationTestCase):
    """What a translation does to the field and the email."""

    def test_a_tap_replaces_the_details_with_their_english_translation(self):
        """The email shows it at once; lines and blank lines stay, and the pair starts at the translation language."""
        self.open_details('Затримка\n\n + 20 хв', preferences={'translationLanguage': 'uk'})
        expect(self.details_button()).to_have_text('Translate to English')
        self.details_button().click()
        self.assert_details('[en] Затримка\n\n[en]  + 20 хв')
        self.assertEqual(self.email(), ('Late', 'At DAX5: [en] Затримка\n\n[en]  + 20 хв. Ann'))
        self.assertEqual(self.translator.state('creates'), ['uk-en'])
        self.assertEqual(self.translator.state('destroyed'), ['uk-en'])
        expect(self.details_button()).to_be_focused()

    def test_only_details_with_text_can_be_translated(self):
        """Blank text counts as none."""
        self.open_details('')
        expect(self.details_button()).to_be_disabled()
        self.field().fill('Опоздал')
        expect(self.details_button()).to_be_enabled()
        self.field().fill(' \n ')
        expect(self.details_button()).to_be_disabled()

    def test_a_browser_without_the_translator_api_offers_only_the_google_link(self):
        """The row keeps its link, and the empty status takes no room."""
        self.open_fresh({'ownTemplates': [self.own_template(1, 'Mine', 'Late', '{{details}}')]})
        self.choose(f'own:{1:016x}')
        self.field().fill('Опоздал')
        expect(self.page.locator('#detailsGoogleLink')).to_be_visible()
        expect(self.details_button()).to_be_hidden()
        status = self.page.locator('#detailsTranslationStatus')
        self.assertEqual(status.evaluate('element => [element.offsetHeight, getComputedStyle(element).margin]'), [0, '0px'])
        self.open_details()
        expect(self.details_button()).to_be_visible()


class DetailsRestoringTests(DetailsTranslationTestCase):
    """How the original text is kept and brought back."""

    def test_the_original_text_comes_back_after_the_translation_was_corrected(self):
        """The field and the email get it, the button that did it disappears, and the focus moves to the field."""
        self.open_details('Опоздал\n\nна блок')
        expect(self.restore_button()).to_be_hidden()
        self.details_button().click()
        self.assert_details('[en] Опоздал\n\n[en] на блок')
        expect(self.restore_button()).to_have_text('Restore original text')
        self.field().fill('I was late')
        self.assertEqual(self.email()[1], 'At DAX5: I was late. Ann')
        self.restore_button().click()
        self.assert_details('Опоздал\n\nна блок')
        self.assertEqual(self.email()[1], 'At DAX5: Опоздал\n\nна блок. Ann')
        expect(self.restore_button()).to_be_hidden()
        expect(self.field()).to_be_focused()

    def test_translating_the_page_s_own_translation_again_keeps_the_original(self):
        """The unchanged translation is not another text, however often it is translated."""
        self.open_details()
        for text in ['[en] Опоздал', '[en] [en] Опоздал', '[en] [en] [en] Опоздал']:
            self.details_button().click()
            self.assert_details(text)
        self.restore_button().click()
        self.assert_details('Опоздал')

    def test_translating_a_corrected_translation_makes_it_the_original(self):
        """What the driver corrected is another text."""
        self.open_details()
        self.details_button().click()
        self.assert_details('[en] Опоздал')
        self.field().fill('I was late')
        self.details_button().click()
        self.assert_details('[en] I was late')
        self.restore_button().click()
        self.assert_details('I was late')

    def test_only_a_translated_text_replaces_the_original(self):
        """A failed or a stopped translation leaves the earlier original; the next one that succeeds takes its place."""
        self.open_details()
        self.details_button().click()
        self.assert_details('[en] Опоздал')
        self.translator.set(translateError='UnknownError')
        self.details_button().click()
        self.assert_details('[en] Опоздал', FAILED)
        self.translator.set(translateError='')
        self.start('translation')
        self.field().fill('Застрял')
        self.restore_button().click()
        self.assert_details('Опоздал')
        self.translator.set(holdTranslate=False)
        for text in ['Опоздал на час', 'Застрял']:
            self.field().fill(text)
            self.details_button().click()
            self.assert_details(f'[en] {text}')
        self.restore_button().click()
        self.assert_details('Застрял')


class DetailsTranslationRunTests(DetailsTranslationTestCase):
    """What stops a translation that is being made. Each stop is no failure, also where the browser ignores the abort."""

    def test_details_changed_during_a_translation_stay(self):
        """The answer for the older text is dropped, and there is no original text to restore."""
        for stage, ignore in self.RUNS:
            with self.subTest(stage, ignore_abort=ignore):
                self.open_details()
                self.start(stage, ignore)
                self.field().fill('Опоздал на час')
                self.assert_details('Опоздал на час')
                self.answer(stage)
                self.assert_details('Опоздал на час')
                expect(self.restore_button()).to_be_hidden()
                expect(self.details_button()).to_be_enabled()
                self.assertEqual(self.translator.sent_texts(), [] if stage == 'creation' else ['Опоздал'])

    def test_details_a_template_changed_during_a_translation_stay(self):
        """A new default value of the template counts as a change like typing."""
        self.open_translating({'ownTemplates': [self.own_template(1, 'Mine', 'Late', '{{details "Arrived"}}')]})
        self.choose(f'own:{1:016x}')
        self.start('translation', ignore=True)
        self.open_editor()
        self.page.locator('#templateBody').fill('{{details "Left"}}')
        self.assert_details('Left')
        self.answer('translation')
        self.assert_details('Left')

    def test_a_template_without_the_field_stops_the_translation(self):
        """The hidden field keeps the driver's text, also for a template that has the field, with nothing to restore."""
        own = [self.own_template(1, 'Mine', 'Late', '{{details}}'), self.own_template(2, 'Other', 'Late', 'Gone')]
        for stage, ignore in self.RUNS:
            with self.subTest(stage, ignore_abort=ignore):
                self.open_details(preferences={'ownTemplates': own})
                self.start(stage, ignore)
                self.choose(f'own:{2:016x}')
                expect(self.field()).to_be_hidden()
                self.answer(stage)
                self.assert_details('Опоздал')
                self.choose(f'own:{1:016x}')
                self.assert_details('Опоздал')
                expect(self.restore_button()).to_be_hidden()
                expect(self.details_button()).to_be_enabled()
                self.assertEqual(self.translator.sent_texts(), [] if stage == 'creation' else ['Опоздал'])

    def test_another_translation_language_stops_the_translation(self):
        """The text stays, and the next tap translates it from the new language."""
        for stage, ignore in self.RUNS:
            with self.subTest(stage, ignore_abort=ignore):
                self.open_details()
                self.start(stage, ignore)
                self.page.locator('#translationLanguage').select_option('uk')
                self.assert_details('Опоздал')
                self.answer(stage)
                self.assert_details('Опоздал')
                expect(self.restore_button()).to_be_hidden()
                self.translator.set(holdCreate=False, holdTranslate=False)
                self.details_button().click()
                self.assert_details('[en] Опоздал')
                self.assertEqual(self.translator.state('creates'), ['ru-en', 'uk-en'])

    def test_a_second_tap_starts_over(self):
        """The older answer never replaces the newer one, nor stops it, whichever comes first."""
        for stage, ignore in self.RUNS:
            for first in ['older', 'newer'] if ignore and stage == 'translation' else ['newer']:
                with self.subTest(stage, ignore_abort=ignore, first=first):
                    self.open_details()
                    self.start(stage, ignore)
                    self.start('translation', ignore)
                    self.page.wait_for_function('count => testTranslator.held.length === count', arg=2 if stage == 'translation' else 1)
                    if first == 'older':
                        self.answer('translation')
                        self.assert_details('Опоздал', UPDATING)
                    self.page.evaluate('testTranslator.held.pop().resolve()')
                    self.assert_details('[en] Опоздал')
                    self.restore_button().click()
                    self.assert_details('Опоздал')
                    if first == 'newer':
                        self.answer(stage)
                        self.assert_details('Опоздал')
                        expect(self.restore_button()).to_be_hidden()

    def test_restoring_the_original_text_stops_a_translation(self):
        """The original stays in the field, also when the translation being made is of that very text."""
        for stage, ignore in self.RUNS:
            for text in ['I was late', 'Опоздал']:
                with self.subTest(stage, ignore_abort=ignore, translated=text):
                    self.open_details()
                    self.details_button().click()
                    self.assert_details('[en] Опоздал')
                    self.field().fill(text)
                    self.start(stage, ignore)
                    self.restore_button().click()
                    self.assert_details('Опоздал')
                    self.answer(stage)
                    self.assert_details('Опоздал')
                    expect(self.restore_button()).to_be_hidden()


class DetailsTranslationDraftTests(DetailsTranslationTestCase):
    """The draft holds the English details like typed ones, and the original text never leaves the page."""

    def test_clear_drops_the_translation_at_every_stage(self):
        """Nothing that comes after Clear changes the empty page, and the translation language stays."""
        for stage, ignore in [*self.RUNS, ('done', False)]:
            with self.subTest(stage, ignore_abort=ignore):
                self.open_details(preferences={'translationLanguage': 'uk'})
                self.details_button().click()
                self.assert_details('[en] Опоздал')
                if stage != 'done':
                    self.start(stage, ignore)
                self.page.locator('#clearDraft').click()
                self.assert_details('')
                if stage != 'done':
                    self.answer(stage)
                self.assert_details('')
                self.assert_no_template()
                self.assertEqual(self.page.evaluate('location.hash'), '')
                self.choose(f'own:{1:016x}')
                expect(self.restore_button()).to_be_hidden()
                expect(self.details_button()).to_be_disabled()
                self.assertEqual(self.page.locator('#translationLanguage').input_value(), 'uk')

    def test_an_edited_email_follows_the_translated_and_the_restored_details(self):
        """The manual edits stay and the address follows, as when the driver types the details."""
        self.open_details()
        self.page.locator('#subject').fill('My subject')
        self.page.locator('#body').press_sequentially('Hi! ')
        edited = self.email()[1]
        self.assertIn('Hi! ', edited)
        self.details_button().click()
        self.assert_details('[en] Опоздал')
        self.assertEqual(self.email(), ('My subject', edited.replace('Опоздал', '[en] Опоздал')))
        expect(self.page.locator('#pendingNotice')).to_be_hidden()
        self.state_with_details('[en] Опоздал')
        self.restore_button().click()
        self.assertEqual(self.email(), ('My subject', edited))
        self.state_with_details('Опоздал')

    def test_an_email_that_cannot_follow_its_fields_shows_the_notice(self):
        """An email from a link without bound values stays, and the page offers to update it, as for typed details."""
        self.open_translating(address=self.make_link({
            'template': {'key': 'custom', 'subject': 'S', 'body': '{{details}}'}, 'fields': {'details': 'Опоздал'},
            'edits': {'subject': 'My subject', 'body': 'Mine'}}))
        expect(self.page.locator('#subject')).to_have_value('My subject')
        expect(self.page.locator('#pendingNotice')).to_be_hidden()
        self.details_button().click()
        self.assert_details('[en] Опоздал')
        expect(self.page.locator('#pendingText')).to_contain_text('The block details have changed.')
        self.assertEqual(self.email(), ('My subject', 'Mine'))

    def test_the_link_and_the_storage_never_hold_the_original_text(self):
        """Both hold only the English text, which stays after a reload, while the original one is gone."""
        self.open_details()
        self.page.locator('#name').dispatch_event('change')
        stored = self.storage(self.page)
        self.details_button().click()
        self.assert_details('[en] Опоздал')
        state = self.state_with_details('[en] Опоздал')
        self.assertIn('[en] Опоздал', state['email']['body'])
        self.assertNotIn('Опоздал', json.dumps(state, ensure_ascii=False).replace('[en] Опоздал', ''))
        self.field().fill('I was late')
        state = self.state_with_details('I was late')
        self.assertNotIn('Опоздал', json.dumps(state, ensure_ascii=False))
        self.page.locator('#name').dispatch_event('change')
        self.assertEqual(self.storage(self.page), stored)
        self.assertEqual(self.page.evaluate('[sessionStorage.length, history.state]'), [0, None])
        self.page.reload()
        self.assert_details('I was late')
        expect(self.details_button()).to_be_enabled()
        expect(self.restore_button()).to_be_hidden()


if __name__ == '__main__':
    unittest.main()
