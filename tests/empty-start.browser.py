"""Browser checks of the empty start: the page with no template chosen, the email written without a template, and the
places that lead to this state; build dist/index.html before running this file."""
import unittest

from playwright.sync_api import expect

from helpers.browser import URL
from helpers.empty_start import EmptyStartTestCase


class EmptyStartTests(EmptyStartTestCase):
    """How the empty start opens, what it keeps in the address and what choosing a template changes."""
    def test_the_page_without_a_draft_opens_with_no_template_and_an_empty_email(self):
        """Also with a saved name and own templates, and with no draft badge."""
        cases = {'new browser': None, 'saved name and own templates': {'name': 'Ann Driver', 'ownTemplates': [self.own_template(1, 'Mine')]}}
        for case, preferences in cases.items():
            with self.subTest(case):
                self.open_fresh(preferences)
                self.assert_no_template()
                self.assertEqual(self.email(), ('', ''))
                self.assertFalse(self.page.locator('#draftBadge').is_visible())

    def test_the_address_holds_no_draft_while_there_is_nothing_in_it(self):
        """Entering something adds a fragment and taking it back removes it; the query stays."""
        saved = {'name': 'Ann Driver', 'addresses': {'custom': 'mine@example.com'}}
        self.open_fresh(saved, URL + '?from=test')
        self.page.wait_for_timeout(300)
        self.assertEqual(self.page.evaluate('location.href'), URL + '?from=test')
        drafts = {
            'text': (lambda: self.page.locator('#body').fill('Hello'), lambda: self.page.locator('#body').fill('')),
            'recipient': (lambda: self.page.locator('#sendJeff').check(), lambda: self.page.locator('#sendJeff').uncheck()),
            'address': (lambda: self.page.locator('#emailCustom').fill('other@example.com'),
                        lambda: self.page.locator('#emailCustom').fill('mine@example.com')),
        }
        for case, (enter, take_back) in drafts.items():
            with self.subTest(case):
                enter()
                self.page.wait_for_function('location.hash.length > 1')
                take_back()
                self.page.wait_for_function('!location.hash')
                self.assertEqual(self.page.evaluate('location.href'), URL + '?from=test')

    def test_the_type_button_asks_to_choose_a_type_in_russian(self):
        """The text of the type button with no template chosen is translated."""
        self.open_fresh({'language': 'ru'})
        self.assertEqual(self.page.locator('#typeButtonText').inner_text(), 'Выбери тип обращения')

    def test_choosing_a_template_shows_its_fields_the_editor_and_the_email_and_a_reload_restores_the_draft(self):
        """The address holds the chosen key, from which a reload restores the choice and the subject."""
        self.open_fresh()
        self.choose('accountPause')
        template = self.page.evaluate('FLEX_CLAIMER_DATA.templates.accountPause')
        self.assertEqual(self.page.locator('#typeButtonText').inner_text(), template['label'])
        self.assertEqual(self.shown_fields(), ['Issue type', 'Name for signature'])
        self.assertTrue(self.page.locator('#templateEditor').is_visible())
        self.assertTrue(self.page.locator('#typeHint').is_visible())
        self.assertEqual(self.email()[0], template['subject'])
        self.assertEqual(self.page.locator('#draftBadge').inner_text(), 'Template')
        self.address_state('state => state.template?.key === "accountPause"')
        self.page.reload()
        expect(self.page.locator('#type')).to_have_value('accountPause')
        self.assertEqual(self.email()[0], template['subject'])

    def test_new_template_preselects_blank(self):
        """On the empty start the "New template…" dialog has "Blank" selected as the base."""
        self.open_fresh()
        self.open_new_template()
        base = self.page.locator('#newTemplateBase')
        self.assertEqual(base.locator('option:checked').inner_text(), 'Blank')


class HandWrittenEmailTests(EmptyStartTestCase):
    """An email written without a template."""
    def write(self, subject='By hand', body='My own words'):
        """Opens the empty start and types the email."""
        self.open_link(self.page, URL)
        self.page.locator('#subject').fill(subject)
        self.page.locator('#body').fill(body)

    def test_an_email_that_is_not_written_cannot_be_created(self):
        """Creating it shows an error and opens no mail link."""
        self.open_link(self.page, URL)
        self.page.locator('#createEmail').click()
        self.assertEqual(self.page.locator('#error').inner_text(), 'Enter an email subject and body.')
        self.assertFalse(self.page.evaluate('Boolean(window.testMailto)'))

    def test_a_hand_written_email_is_created_and_copied(self):
        """The mail link carries support, the subject and the body; "Copy" takes the email body alone."""
        self.write()
        self.assert_no_template()
        self.assertEqual(self.page.locator('#draftBadge').inner_text(), 'Edited by you')
        self.page.locator('#createEmail').click()
        self.assertEqual(self.page.evaluate('window.testMailto'),
                         'mailto:flex-representative-support@amazon.com?subject=By%20hand&body=My%20own%20words')
        self.stub_clipboard()
        self.page.locator('#copyMenu > summary').click()
        self.page.locator('#copy').click()
        self.page.wait_for_function('window.testCopied !== undefined')
        self.assertEqual(self.page.evaluate('window.testCopied'), 'My own words')

    def test_a_link_of_a_hand_written_email_opens_the_text_with_no_template_and_a_reload_keeps_it(self):
        """The share link and the address after it carry the text and no template."""
        self.write()
        self.stub_clipboard()
        self.page.locator('#copyMenu > summary').click()
        self.page.locator('#copyShareLink').click()
        self.page.wait_for_function('window.testCopied !== undefined')
        self.open_fresh(address=self.page.evaluate('window.testCopied'))
        for case in ['opened', 'reloaded']:
            with self.subTest(case):
                expect(self.page.locator('#body')).to_have_value('My own words')
                self.assert_no_template()
                self.assertEqual(self.email()[0], 'By hand')
                self.assertEqual(self.page.locator('#draftBadge').inner_text(), 'Edited by you')
                self.assertNotIn('template', self.address_state())
                self.page.reload()

    def test_choosing_a_template_keeps_the_hand_written_text_until_it_is_updated_from_the_template(self):
        """A notice offers the update, and only taking it replaces the typed text."""
        self.write()
        self.choose('accountPause')
        self.assertEqual(self.email(), ('By hand', 'My own words'))
        self.assertTrue(self.page.locator('#pendingNotice').is_visible())
        self.assertIn('The template has changed.', self.page.locator('#pendingText').inner_text())
        self.page.locator('#regenerate').click()
        self.assertEqual(self.email()[0], self.page.evaluate('FLEX_CLAIMER_DATA.templates.accountPause.subject'))
        self.assertNotIn('My own words', self.email()[1])
        self.assertFalse(self.page.locator('#pendingNotice').is_visible())
        self.assertEqual(self.page.locator('#draftBadge').inner_text(), 'Template')

    def test_an_email_written_and_emptied_again_counts_as_not_written(self):
        """Only with both parts empty does the badge go, and a template then fills the email without a notice."""
        self.write()
        self.page.locator('#subject').fill('')
        self.assertEqual(self.page.locator('#draftBadge').inner_text(), 'Edited by you')
        self.page.locator('#body').fill('')
        self.assertFalse(self.page.locator('#draftBadge').is_visible())
        self.choose('accountPause')
        self.assertEqual(self.email()[0], self.page.evaluate('FLEX_CLAIMER_DATA.templates.accountPause.subject'))
        self.assertFalse(self.page.locator('#pendingNotice').is_visible())


class DeletedTemplateTests(EmptyStartTestCase):
    """What the page shows after the chosen own template is deleted."""
    def open_own(self, *templates):
        """Opens a fresh page with the given stored own templates, the first one chosen."""
        self.open_fresh({'ownTemplates': list(templates)})
        self.choose(f'own:{templates[0]["id"]}')

    def delete(self):
        """Deletes the chosen own template with the button of the editor."""
        self.open_editor()
        self.page.locator('#deleteOwnTemplate').click()

    def test_deleting_a_template_without_a_base_leaves_no_template_and_an_empty_email(self):
        """No badge, status or draft in the address is left behind."""
        self.open_own(self.own_template(1, 'Mine'))
        self.delete()
        self.assert_no_template()
        self.assertEqual(self.email(), ('', ''))
        self.assertFalse(self.page.locator('#draftBadge').is_visible())
        self.assertEqual(self.page.locator('#typeStatus').inner_text(), '')
        self.page.wait_for_function('!location.hash')

    def test_an_edited_email_stays_without_a_notice_after_its_template_without_a_base_is_deleted(self):
        """The pending notice and error go with the template, and the address no longer carries one."""
        self.open_own(self.own_template(1, 'Mine'))
        self.page.locator('#body').fill('My own words')
        self.open_editor()
        self.page.locator('#templateSubject').fill('Another subject')
        self.page.locator('#createEmail').click()
        self.assertTrue(self.page.locator('#pendingNotice').is_visible())
        self.delete()
        self.assert_no_template()
        self.assertEqual(self.email(), ('Own subject', 'My own words'))
        self.assertEqual(self.page.locator('#draftBadge').inner_text(), 'Edited by you')
        self.assertEqual(self.page.locator('#error').inner_text(), '')
        self.assertNotIn('template', self.address_state('state => !state.template'))

    def test_deleting_a_template_with_a_base_chooses_the_base(self):
        """An email without manual edits takes the shipped subject of the base template, with no notice."""
        self.open_own(self.based_on_builtin(1, 'Mine', 'accountPause', 'Old subject', 'Old body'))
        self.delete()
        self.assertEqual(self.page.locator('#type').input_value(), 'accountPause')
        self.assertEqual(self.email()[0], self.page.evaluate('FLEX_CLAIMER_DATA.templates.accountPause.subject'))
        self.assertFalse(self.page.locator('#pendingNotice').is_visible())

    def test_an_edited_email_stays_with_the_notice_after_its_template_with_a_base_is_deleted(self):
        """The base template is chosen, but the manual edit and the old subject stay."""
        self.open_own(self.based_on_builtin(1, 'Mine', 'accountPause', 'Old subject', 'Old body'))
        self.page.locator('#body').fill('My own words')
        self.delete()
        self.assertEqual(self.page.locator('#type').input_value(), 'accountPause')
        self.assertEqual(self.email(), ('Old subject', 'My own words'))
        self.assertTrue(self.page.locator('#pendingNotice').is_visible())

    def test_a_deletion_that_storage_refuses_is_told_under_the_issue_type_until_a_template_is_chosen(self):
        """The status follows a language switch and clears when a template is chosen."""
        self.open_own(self.own_template(1, 'Mine'))
        self.page.evaluate("() => { Storage.prototype.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); }; }")
        self.delete()
        self.assert_no_template()
        status = self.page.locator('#typeStatus')
        self.assertTrue(status.is_visible())
        self.assertEqual(status.inner_text(), 'Template deleted for this page only. Browser storage is unavailable, so it comes back when the page is reopened.')
        self.page.locator('#language').select_option('ru')
        self.assertEqual(status.inner_text(), 'Шаблон удалён только для этой страницы. Браузер не разрешил сохранение, поэтому шаблон вернётся, когда страница откроется снова.')
        self.choose('custom')
        self.assertEqual(status.inner_text(), '')

    def test_a_refused_deletion_of_a_template_with_a_base_is_told_in_the_editor(self):
        """The status goes to the editor of the base template, and none under the issue type."""
        self.open_own(self.based_on_builtin(1, 'Mine', 'accountPause'))
        self.page.evaluate("() => { Storage.prototype.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); }; }")
        self.delete()
        self.assertEqual(self.page.locator('#type').input_value(), 'accountPause')
        self.assertIn('Template deleted for this page only.', self.page.locator('#templateStatus').inner_text())
        self.assertEqual(self.page.locator('#typeStatus').inner_text(), '')

    def test_the_empty_status_under_the_issue_type_takes_no_room(self):
        """Hiding the empty status does not change the height of its field."""
        self.open_fresh()
        heights = self.page.evaluate('''() => {
          const status = document.getElementById('typeStatus'), field = status.closest('.field'), shown = field.offsetHeight;
          status.hidden = true;
          return [shown, field.offsetHeight];
        }''')
        self.assertEqual(heights[0], heights[1])


if __name__ == '__main__':
    unittest.main()
