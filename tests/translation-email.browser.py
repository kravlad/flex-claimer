"""Browser checks of the email translation: opening and closing it, its button and how it follows the email; build
dist/index.html before running this file."""
import json
import unittest

from playwright.sync_api import expect

from helpers.email_translation import EmailTranslationTestCase


class EmailTranslationBlockTests(EmailTranslationTestCase):
    """What the block shows and when it is offered."""

    def test_a_tap_shows_the_translated_subject_and_body_under_the_email(self):
        """Lines and blank lines match those of the email; blank ones are not sent to the translator."""
        self.open_email('Late', 'Hello,\n\nI was late.\n  \nBye')
        self.assertFalse(self.block().is_visible())
        self.button().click()
        self.assert_translation('[ru] Late', '[ru] Hello,\n\n[ru] I was late.\n  \n[ru] Bye')
        self.assertEqual(self.translator.state('creates'), ['en-ru'])
        self.assertEqual(self.translator.sent_texts(), ['Late', 'Hello,', 'I was late.', 'Bye'])

    def test_the_translation_is_read_only_marked_with_its_language_and_apart_from_the_email(self):
        """It holds no control, keeps the lines, wraps a long word and does not look like the fields of the email."""
        self.open_email('Late', 'One\n\nThree ' + 'x' * 300, preferences={'translationLanguage': 'uk'})
        self.button().click()
        self.assert_translation('[uk] Late', '[uk] One\n\n[uk] Three ' + 'x' * 300)
        self.assertEqual(self.block().locator('.translation-caption').all_inner_texts(), ['SUBJECT', 'EMAIL BODY'])
        self.assertEqual(self.block().locator('input, textarea, button, [contenteditable]').count(), 0)
        for name in ['translatedSubject', 'translatedBody']:
            element = self.page.locator(f'#{name}')
            expect(element).to_have_attribute('lang', 'uk')
            expect(element).to_have_attribute('dir', 'auto')
            self.assertTrue(element.evaluate('element => element.scrollWidth <= element.clientWidth'), name)
        self.assertTrue(self.page.locator('#translatedBody').inner_text().startswith('[uk] One\n\n[uk] Three x'))
        background = 'element => getComputedStyle(element).backgroundColor'
        self.assertNotEqual(self.block().evaluate(background), self.page.locator('#body').evaluate(background))

    def test_a_second_tap_closes_the_block_and_frees_the_translator(self):
        """The button tells what it does next, also to screen readers and after a switch of the interface language."""
        self.open_email()
        self.assert_closed()
        expect(self.button()).to_have_attribute('aria-controls', 'emailTranslation')
        self.button().click()
        self.assert_translation('[ru] Late', '[ru] Hello')
        expect(self.button()).to_have_text('Hide translation')
        expect(self.button()).to_have_attribute('aria-expanded', 'true')
        self.page.locator('#language').select_option('ru')
        expect(self.button()).to_have_text('Скрыть перевод')
        self.assertEqual(self.translator.state('destroyed'), [])
        self.button().click()
        expect(self.block()).to_be_hidden()
        expect(self.button()).to_have_text('Показать перевод')
        self.assertEqual(self.translator.state('destroyed'), ['en-ru'])
        self.button().click()
        self.assert_translation('[ru] Late', '[ru] Hello')

    def test_a_browser_without_the_translator_api_shows_nothing_of_it(self):
        """Only the Google Translate link stays, and an empty status takes no room above the "Create email" area."""
        self.open_fresh()
        self.write('Late', 'Hello')
        self.assertFalse(self.button().is_visible())
        self.assertFalse(self.block().is_visible())
        self.assertTrue(self.page.locator('#emailGoogleLink').is_visible())
        status = self.page.locator('#emailTranslationStatus')
        self.assertEqual(status.evaluate('element => [element.offsetHeight, getComputedStyle(element).margin]'), [0, '0px'])
        self.open_email()
        self.assertTrue(self.button().is_visible())

    def test_only_an_email_with_text_can_be_translated(self):
        """Blank text counts as none and closes an open block; a subject or a body alone is enough, also unfinished."""
        self.open_translating()
        expect(self.button()).to_be_disabled()
        expect(self.button()).to_have_css('opacity', '0.5')
        for field, texts in {'subject': ('[ru] At {{station}}', ''), 'body': ('', '[ru] At {{station}}')}.items():
            with self.subTest(field):
                self.page.locator(f'#{field}').fill('At {{station}}')
                expect(self.button()).to_be_enabled()
                self.button().click()
                for name, text in zip(['translatedSubject', 'translatedBody'], texts):
                    expect(self.page.locator(f'#{name}')).to_have_text(text)
                self.page.locator(f'#{field}').fill(' ')
                expect(self.button()).to_be_disabled()
                self.assert_closed()


class EmailTranslationFollowTests(EmailTranslationTestCase):
    """How the open translation follows the email."""

    def test_an_old_translation_is_never_shown_as_current(self):
        """It disappears at once on a change and leaves its room; the new one shows only when it is complete."""
        self.open_email('Late', 'Hello\n\nBye')
        self.button().click()
        self.assert_translation('[ru] Late', '[ru] Hello\n\n[ru] Bye')
        height = self.block().bounding_box()['height']
        self.translator.set(holdTranslate=True)
        self.page.locator('#body').fill('Hi')
        self.assert_updating()
        self.assertEqual(self.block().bounding_box()['height'], height)
        self.translator.release('Late')
        self.translator.wait_until_held('Hi')
        self.assert_updating()
        self.translator.release('Hi')
        self.assert_translation('[ru] Late', '[ru] Hi')
        self.assertEqual(self.translator.state('creates'), ['en-ru'])

    def test_quick_changes_give_one_translation_after_a_pause(self):
        """The email is sent to the translator 500 ms after the last change; a change of something else sends nothing."""
        self.open_email()
        self.button().click()
        self.assert_translation('[ru] Late', '[ru] Hello')
        self.page.clock.install()
        self.page.clock.pause_at(self.page.evaluate('Date.now()') + 1000)
        for body in ['H', 'Hi', 'Hi all']:
            self.page.locator('#body').fill(body)
            self.page.clock.run_for(499)
            self.assert_updating()
        self.assertEqual(self.translator.sent_texts(), ['Late', 'Hello'])
        self.page.clock.run_for(1)
        self.assert_translation('[ru] Late', '[ru] Hi all')
        self.assertEqual(self.translator.sent_texts(), ['Late', 'Hello', 'Late', 'Hi all'])
        self.page.locator('#sendJeff').click()
        self.page.locator('#language').select_option('ru')
        self.page.clock.run_for(1000)
        self.assert_translation('[ru] Late', '[ru] Hi all')
        self.assertEqual(len(self.translator.sent_texts()), 4)

    def test_an_answer_for_an_older_text_never_replaces_a_newer_one(self):
        """The older translation is aborted; where the browser ignores that, its late answer is dropped."""
        for ignore in [False, True]:
            for late in ['before', 'after']:
                with self.subTest(ignore_abort=ignore, answered=late):
                    self.open_email('Old', '')
                    self.translator.set(holdTranslate=True, ignoreAbort=ignore)
                    self.button().click()
                    self.translator.wait_until_held('Old')
                    self.page.locator('#subject').fill('New')
                    self.translator.wait_until_held('New')
                    if late == 'before':
                        self.translator.release('Old')
                        self.assert_updating()
                    self.translator.release('New')
                    self.assert_translation('[ru] New', '')
                    if late == 'after':
                        self.translator.release('Old')
                        self.assert_translation('[ru] New', '')

    def test_the_translation_follows_every_kind_of_change(self):
        """A field, a manual edit, "Update from template" and another template reach the open translation."""
        self.open_translating({'name': 'Ann', 'ownTemplates': [
            self.own_template(1, 'One', 'Subject', 'At {{station}}, {{name}}'), self.own_template(2, 'Two', 'Other', 'By {{name}}')]})
        self.choose(f'own:{1:016x}')
        self.button().click()
        self.assert_translation('[ru] Subject', '[ru] At , Ann')
        for change, subject, body in [
            (lambda: self.page.locator('#station').fill('DAX5'), 'Subject', 'At DAX5, Ann'),
            (lambda: self.page.locator('#subject').fill('Mine'), 'Mine', 'At DAX5, Ann'),
            (lambda: self.page.locator('#resetEdits').click(), 'Subject', 'At DAX5, Ann'),
            (lambda: self.choose(f'own:{2:016x}'), 'Other', 'By Ann'),
        ]:
            with self.subTest(subject=subject, body=body):
                change()
                self.assert_updating()
                self.assert_translation(f'[ru] {subject}', f'[ru] {body}')

    def test_an_edited_email_whose_template_is_deleted_stays_translated(self):
        """The email keeps its text, so its open translation stays as it is and nothing is translated again."""
        self.open_translating({'name': 'Ann', 'ownTemplates': [self.own_template(1, 'One', 'Subject', 'By {{name}}')]})
        self.choose(f'own:{1:016x}')
        self.page.locator('#subject').fill('Mine')
        self.button().click()
        self.assert_translation('[ru] Mine', '[ru] By Ann')
        self.open_editor()
        self.page.locator('#deleteOwnTemplate').click()
        self.assertEqual(self.page.locator('#type').input_value(), '')
        self.assertEqual(self.email(), ('Mine', 'By Ann'))
        self.page.wait_for_timeout(700)
        self.assert_translation('[ru] Mine', '[ru] By Ann')
        self.assertEqual(self.translator.sent_texts(), ['Mine', 'By Ann'])


class EmailTranslationDraftTests(EmailTranslationTestCase):
    """The email translation is no part of the draft and never leaves the page."""

    def test_clear_closes_the_block_at_every_stage(self):
        """Nothing that comes after Clear opens it, and the same email written again is translated anew."""
        stages = {
            'shown': ({}, lambda: self.assert_translation('[ru] Late', '[ru] Hello')),
            'being translated': ({'holdTranslate': True}, lambda: self.translator.wait_until_held('Late')),
            'being downloaded': ({'holdCreate': True}, lambda: self.translator.progress(0.5)),
        }
        for stage, (switches, reached) in stages.items():
            with self.subTest(stage):
                self.open_email()
                self.translator.set(**switches)
                self.button().click()
                reached()
                self.page.locator('#clearDraft').click()
                self.assert_closed()
                expect(self.button()).to_be_disabled()
                self.translator.set(holdCreate=False, holdTranslate=False)
                self.write('Late', 'Hello')
                self.assert_closed()
                self.button().click()
                self.assert_translation('[ru] Late', '[ru] Hello')
                self.assertEqual(self.translator.state('creates'), ['en-ru', 'en-ru'])

    def test_the_block_is_closed_after_a_reload(self):
        """The email comes back from the address; its translation needs a new tap."""
        self.open_email()
        self.button().click()
        self.assert_translation('[ru] Late', '[ru] Hello')
        self.address_state("state => state.email.subject === 'Late' && state.email.body === 'Hello'")
        self.page.reload()
        expect(self.page.locator('#body')).to_have_value('Hello')
        expect(self.button()).to_be_enabled()
        self.page.wait_for_timeout(700)
        self.assert_closed()
        self.assertEqual(self.translator.state('creates'), [])

    def test_the_translation_never_leaves_the_page(self):
        """The created email, the copies, the shared text, the links and the storage hold only the English email."""
        self.open_translating({'name': 'Ann'})
        self.stub_clipboard()
        self.page.evaluate('''() => {
          Object.defineProperty(navigator, 'share', {configurable: true, value: async data => { window.testShared = data; }});
          document.getElementById('share').hidden = false;
          HTMLAnchorElement.prototype.click = function() { window.testMailto = this.href; };
        }''')
        self.write('Late', 'Hello')
        # Creating an email stores the preferences, so the storage is compared after the first one.
        self.page.locator('#createEmail').click()
        stored = self.storage(self.page)
        self.address_state("state => state.email.body === 'Hello'")
        address = self.page.evaluate('location.href')
        self.button().click()
        self.assert_translation('[ru] Late', '[ru] Hello')
        self.page.locator('#createEmail').click()
        self.assertTrue(self.page.evaluate('testMailto').endswith('?subject=Late&body=Hello'))
        self.assertEqual(self.copied_by('copy'), 'Hello')
        copied = json.loads(self.copied_by('copyJson'))
        self.assertEqual((copied['subject'], copied['body']), ('Late', 'Hello'))
        self.assertEqual(self.copied_by('copyShareLink'), address)
        self.page.locator('#share').click()
        self.assertEqual(self.page.evaluate('testShared'), {'text': 'Hello'})
        self.assertEqual(self.page.evaluate('location.href'), address)
        self.assertEqual(self.storage(self.page), stored)
        self.assertEqual(self.outside_requests, [])

    def test_the_russian_block_fits_a_narrow_screen(self):
        """At 320 px nothing overflows while a long word is translated, and the controls are tall enough to tap."""
        self.open_email('Late', 'Word ' + 'x' * 200, preferences={'language': 'ru'})
        self.page.set_viewport_size({'width': 320, 'height': 700})
        overflow = 'document.documentElement.scrollWidth - document.documentElement.clientWidth'
        self.translator.set(createError='NetworkError')
        self.button().click()
        self.assert_status('Перевести на странице не удалось. Воспользуйся кнопкой «Открыть в Google Translate».')
        self.assertEqual(self.page.evaluate(overflow), 0)
        self.translator.set(createError='')
        self.button().click()
        self.assert_translation('[ru] Late', '[ru] Word ' + 'x' * 200)
        self.assertEqual(self.page.evaluate(overflow), 0)
        self.assertTrue(self.page.locator('#translatedBody').evaluate('element => element.scrollWidth <= element.clientWidth'))
        self.assertGreaterEqual(self.button().bounding_box()['height'], 36)
        self.assertEqual(self.block().locator('.translation-caption').all_text_contents(), ['Тема', 'Текст письма'])


if __name__ == '__main__':
    unittest.main()
