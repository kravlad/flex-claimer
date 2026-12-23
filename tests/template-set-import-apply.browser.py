"""Browser checks of what "Import" of the import dialog of template sets does: the stored templates, the editor and
the email afterwards, and the summary; build dist/index.html before running this file."""
import unittest

from playwright.sync_api import expect

from helpers.import_dialog import ID, ImportDialogTestCase, entry


class ApplyTests(ImportDialogTestCase):
    def confirm(self):
        """Presses Import and waits for the summary."""
        self.page.locator('#importConfirm').click()
        expect(self.page.locator('#importSummary')).to_be_visible()

    def test_import_stores_the_ticked_new_templates_and_they_survive_a_reload(self):
        self.preview(entry(1, 'Gate code'), entry(2, 'Rain', 'Wet', 'So wet'))
        self.row(0).get_by_role('checkbox').uncheck()
        self.confirm()
        expect(self.page.locator('#importPreview')).to_be_hidden()
        expect(self.page.locator('#importConfirm')).to_be_hidden()
        expect(self.page.locator('#importCounts')).to_have_text('Added: 1. Replaced: 0. Skipped: 1.')
        expect(self.page.locator('#importUnsaved')).to_be_hidden()
        stored = [{'id': ID(2), 'name': 'Rain', 'subject': 'Wet', 'body': 'So wet'}]
        self.assertEqual(self.stored_own_templates(), stored)
        self.assertEqual(self.own_menu_names(), ['Rain'])
        self.page.locator('#importClose').click()
        expect(self.page.locator('#importDialog')).to_be_hidden()
        self.page.reload()
        self.assertEqual(self.own_menu_names(), ['Rain'])
        self.assertEqual(self.stored_own_templates(), stored)

    def replacing_the_selected_template(self, edit=None, subject='Set subject {{station}}', body='Set body'):
        """Selects the own template "Late", types edit into its body when given, and previews a set whose "Late" has
        the given text, with Replace chosen."""
        self.seed_own_templates(self.own_template(9, 'Late', 'My subject', 'My body'))
        self.choose(f'own:{ID(9)}')
        if edit is not None:
            self.page.locator('#templateBody').fill(edit)
        self.preview(entry(9, 'Late', subject, body))
        self.row(0).get_by_role('combobox').select_option('replace')

    def test_replacing_the_open_template_with_unsaved_edits_warns_before_import(self):
        warning = 'Replacing drops your unsaved edits of this template.'
        self.replacing_the_selected_template('My edit')
        select = self.row(0).get_by_role('combobox')
        expect(self.row(0).locator('.notice')).to_have_text(warning)
        expect(select).to_have_accessible_description(warning)
        expect(select).not_to_have_attribute('aria-invalid', 'true')
        for action in ('both', 'skip'):
            select.select_option(action)
            expect(self.row(0).locator('.notice')).to_have_count(0)
            expect(select).to_have_accessible_description('')
        select.select_option('replace')
        self.row(0).get_by_role('checkbox').uncheck()
        expect(self.row(0).locator('.notice')).to_have_count(0)

    def test_replacing_a_template_without_unsaved_edits_or_not_open_warns_of_nothing(self):
        self.replacing_the_selected_template()
        expect(self.row(0).locator('.notice')).to_have_count(0)
        self.page.locator('#importCancel').click()
        self.choose('custom')
        self.preview(entry(9, 'Late'))
        self.row(0).get_by_role('combobox').select_option('replace')
        expect(self.row(0).locator('.notice')).to_have_count(0)

    def test_the_editor_and_the_email_take_the_text_that_replaced_the_open_template(self):
        self.replacing_the_selected_template('My edit', body='Set body')
        self.confirm()
        self.page.locator('#importClose').click()
        self.assertEqual(self.editor_text(), ('Set subject {{station}}', 'Set body'))
        self.assertEqual(self.page.locator('#type').input_value(), f'own:{ID(9)}')
        expect(self.page.locator('#body')).to_have_value('Set body\n\nThank you,')
        expect(self.page.locator('#station')).to_be_visible()

    def test_an_edited_email_stays_and_offers_the_update_when_the_replaced_text_differs_from_the_working_one(self):
        for subject, body, notice in (('My subject', 'My body', False), ('My subject', 'Set body', True)):
            with self.subTest(body=body):
                self.seed_own_templates(self.own_template(9, 'Late', 'My subject', 'My body'))
                self.choose(f'own:{ID(9)}')
                self.page.locator('#body').fill('Typed by me')
                self.preview(entry(9, 'Later', subject, body))
                self.row(0).get_by_role('combobox').select_option('replace')
                self.confirm()
                self.page.locator('#importClose').click()
                expect(self.page.locator('#body')).to_have_value('Typed by me')
                expect(self.page.locator('#pendingNotice')).to_be_visible(visible=notice)
                expect(self.page.locator('#typeButtonText')).to_have_text('Later')

    def test_without_replacing_it_the_selected_template_keeps_its_unsaved_edits_and_shows_a_changed_base(self):
        base = self.own_template(8, 'Base', 'Base subject', 'Base body')
        self.seed_own_templates(base, self.based_on_own(9, 'Late', base))
        self.choose(f'own:{ID(9)}')
        self.page.locator('#templateBody').fill('My edit')
        self.assertIsNone(self.base_note())
        self.preview(entry(8, 'Base', 'Base subject', 'New base body'))
        self.row(0).get_by_role('combobox').select_option('replace')
        self.confirm()
        self.page.locator('#importClose').click()
        self.assertEqual(self.editor_text(), ('Base subject', 'My edit'))
        self.assertEqual(self.base_note(), 'Its base template has changed since this template took its text.')
        expect(self.page.locator('#body')).to_have_value('My edit\n\nThank you,')


if __name__ == '__main__':
    unittest.main()
