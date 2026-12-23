"""Browser checks of share links that open with no template chosen: links without a template or with a damaged one, and
links that cannot be read; build dist/index.html before running this file."""
import unittest

from playwright.sync_api import expect

from helpers.browser import URL
from helpers.empty_start import EmptyStartTestCase

# Template parts that are not restored: damaged data, text that fails the template check, and a marker of a type
# that no longer exists.
DAMAGED = {
    'data of a known type': {'key': 'custom', 'subject': 5, 'body': 'Damaged'},
    'text of a known type': {'key': 'custom', 'subject': 'Damaged {{#if}}', 'body': 'Damaged'},
    'text of an own template': {'key': 'custom', 'name': 'Theirs', 'subject': 'Damaged {{#if}}', 'body': 'Damaged'},
    'removed type': {'key': 'gone', 'builtin': '01234567'},
}


class EmptyStartLinkTests(EmptyStartTestCase):
    """Share links after which no template is chosen."""
    def test_a_link_without_a_usable_template_opens_its_edits_as_text_with_no_template(self):
        """The reader's name fills {{name}}; only a damaged template is reported as not restored."""
        edits = {'subject': 'By hand', 'body': 'Hello from {{name}}'}
        for case, template in {'no template': None, **DAMAGED}.items():
            with self.subTest(case):
                self.open_fresh({'name': 'Ann Driver'}, self.make_link({**({'template': template} if template else {}), 'edits': edits}))
                expect(self.page.locator('#draftBadge')).to_have_text('Edited by you')
                self.assert_no_template()
                self.assertEqual(self.email(), ('By hand', 'Hello from Ann Driver'))
                notice = self.page.locator('#linkNotice')
                if template:
                    self.assertEqual(notice.inner_text(), 'Some parts of this link could not be restored: template')
                else:
                    self.assertFalse(notice.is_visible())

    def test_a_link_with_bound_values_and_a_damaged_template_opens_its_edits_as_text(self):
        """The bound values are dropped, so the text no longer follows its fields."""
        self.page.locator('#templateSubject').fill('Station {{station}}')
        self.page.locator('#templateBody').fill('Body at {{station}}')
        self.page.locator('#station').fill('DAX5')
        self.page.locator('#body').press_sequentially('Typed. ')
        state = self.address_state('state => state.edits?.body.includes("Typed. ")')
        self.assertIn('model', state['edits'])
        self.open_fresh(address=self.make_link({**state, 'template': DAMAGED['text of a known type']}))
        expect(self.page.locator('#draftBadge')).to_have_text('Edited by you')
        self.assert_no_template()
        self.assertEqual(self.email(), (state['edits']['subject'], state['edits']['body']))
        self.assertNotIn('model', self.address_state()['edits'])
        # The text has no bound values: with a template chosen it does not follow the station.
        self.choose('custom')
        self.open_editor()
        self.page.locator('#templateBody').fill('Body at {{station}}')
        self.page.locator('#station').fill('DLA9')
        self.assertEqual(self.email(), (state['edits']['subject'], state['edits']['body']))
        self.assertTrue(self.page.locator('#pendingNotice').is_visible())

    def test_empty_edits_of_a_link_without_a_template_leave_the_email_not_written(self):
        """No badge shows, and a template chosen next fills the email without a notice."""
        self.open_fresh(address=self.make_link({'template': DAMAGED['removed type'], 'edits': {'subject': '', 'body': ''}}))
        expect(self.page.locator('#linkNotice')).to_be_visible()
        self.assert_no_template()
        self.assertFalse(self.page.locator('#draftBadge').is_visible())
        self.choose('custom')
        self.assertFalse(self.page.locator('#pendingNotice').is_visible())
        self.assertNotEqual(self.email()[1], '')

    def test_a_link_without_a_usable_template_keeps_its_recipients_and_shows_its_fields_with_a_template(self):
        """The link's field values stay in the address and fill the fields a later template shows."""
        fields = {'date': '2026-10-01', 'weekday': 'Friday'}
        recipients = {'support': False, 'jeff': True, 'custom': True, 'address': 'friend@example.com'}
        for case, template in {'no template': None, 'damaged': DAMAGED['text of a known type']}.items():
            with self.subTest(case):
                self.open_fresh(address=self.make_link({**({'template': template} if template else {}), 'fields': fields, 'recipients': recipients}))
                expect(self.page.locator('#recipientHint')).to_contain_text('friend@example.com')
                self.assert_no_template()
                self.assertEqual(self.email(), ('', ''))
                self.assertEqual([self.page.locator(f'#{box}').is_checked() for box in ('sendSupport', 'sendJeff', 'sendCustom')], [False, True, True])
                self.assertEqual(self.address_state()['fields'], fields)
                self.choose('custom')
                self.open_editor()
                self.page.locator('#templateBody').fill('On {{date}}, {{weekday}}')
                self.assertEqual(self.page.locator('#date').input_value(), '2026-10-01')
                self.assertEqual(self.page.locator('#customFieldInput-weekday').input_value(), 'Friday')
                self.assertIn('Friday', self.email()[1])

    def test_an_unreadable_link_opens_the_empty_start_and_stays_in_the_address_until_the_first_edit(self):
        """A notice shows, and the first edit writes a draft without a template over the unreadable link."""
        self.open_fresh(address=URL + '#v1.broken')
        expect(self.page.locator('#linkNotice')).to_be_visible()
        self.page.wait_for_timeout(300)
        self.assert_no_template()
        self.assertEqual(self.email(), ('', ''))
        self.assertEqual(self.page.evaluate('location.hash'), '#v1.broken')
        self.page.locator('#body').fill('Hello')
        state = self.address_state('state => state.edits')
        self.assertEqual((state['edits'], 'template' in state), ({'subject': '', 'body': 'Hello'}, False))


if __name__ == '__main__':
    unittest.main()
