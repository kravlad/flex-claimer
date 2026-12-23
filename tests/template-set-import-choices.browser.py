"""Browser checks of the choices in the preview of the import dialog of template sets: the names of new templates and
copies, Keep both, Replace, Skip and the choice for all matching ones; build dist/index.html before running this
file."""
import unittest

from playwright.sync_api import expect

from helpers.import_dialog import ID, ImportDialogTestCase, entry, template_set


class ChoiceTests(ImportDialogTestCase):
    def name_field(self, row, name):
        """The name field of the row of the template name."""
        return self.row(row).get_by_role('textbox', name=f'Name {name}', exact=True)

    def action(self, row, name):
        """The select of what to do with a row that matches the own template name."""
        return self.row(row).get_by_role('combobox', name=f'What to do with “{name}”', exact=True)

    def confirm(self, counts):
        """Presses Import and checks the counts of the summary."""
        self.page.locator('#importConfirm').click()
        expect(self.page.locator('#importCounts')).to_have_text(counts)

    def stored(self):
        """The stored own templates as (name, body)."""
        return [(template['name'], template['body']) for template in self.stored_own_templates()]

    def test_a_new_template_takes_the_name_typed_in_its_row(self):
        self.preview(entry(1, 'Rain'))
        expect(self.name_field(0, 'Rain')).to_have_value('Rain')
        expect(self.row(0).get_by_role('combobox')).to_have_count(0)
        self.name_field(0, 'Rain').fill('  Storm ')
        self.confirm('Added: 1. Replaced: 0. Skipped: 0.')
        self.assertEqual(self.stored(), [('Storm', 'Set body')])

    def test_a_matching_template_is_kept_beside_mine_under_the_suggested_or_typed_name_by_default(self):
        for typed, saved in ((None, 'Late (2)'), ('Late copy', 'Late copy')):
            with self.subTest(saved=saved):
                self.seed_own_templates(self.own_template(1, 'Late', 'Mine', 'My body'))
                self.preview(entry(1, 'Late'))
                expect(self.action(0, 'Late')).to_have_value('both')
                self.assertEqual(self.action(0, 'Late').locator('option').all_inner_texts(), ['Keep both', 'Replace', 'Skip'])
                expect(self.name_field(0, 'Late')).to_have_value('Late (2)')
                if typed:
                    self.name_field(0, 'Late').fill(typed)
                self.confirm('Added: 1. Replaced: 0. Skipped: 0.')
                self.assertEqual(self.stored(), [('Late', 'My body'), (saved, 'Set body')])
                self.page.locator('#importClose').click()

    def test_replace_gives_my_template_the_text_of_the_set_and_asks_for_no_name(self):
        self.seed_own_templates(self.own_template(9, 'Late', 'Mine', 'My body'))
        self.preview(entry(1, 'late'))
        self.action(0, 'Late').select_option('replace')
        expect(self.name_field(0, 'late')).to_be_hidden()
        self.confirm('Added: 0. Replaced: 1. Skipped: 0.')
        self.assertEqual(self.stored_own_templates(), [{'id': ID(9), 'name': 'late', 'subject': 'Set subject', 'body': 'Set body'}])

    def test_import_is_disabled_while_no_row_would_be_imported(self):
        self.seed_own_templates(self.own_template(9, 'Late'))
        self.preview(entry(1, 'Late'), entry(2, 'Rain'), {'id': '3'})
        confirm = self.page.locator('#importConfirm')
        self.row(1).get_by_role('checkbox').uncheck()
        expect(confirm).to_be_enabled()
        self.action(0, 'Late').select_option('skip')
        expect(self.name_field(0, 'Late')).to_be_hidden()
        expect(confirm).to_be_disabled()
        self.row(1).get_by_role('checkbox').check()
        expect(confirm).to_be_enabled()
        self.row(1).get_by_role('checkbox').uncheck()
        self.action(0, 'Late').select_option('replace')
        expect(confirm).to_be_enabled()
        self.row(0).get_by_role('checkbox').uncheck()
        expect(confirm).to_be_disabled()
        self.page.locator('#importBack').click()
        self.paste(template_set({'id': '3'}))
        expect(confirm).to_be_disabled()

    def test_one_select_sets_the_choice_of_all_matching_rows_and_tells_when_they_differ(self):
        self.seed_own_templates(self.own_template(8, 'Early'), self.own_template(9, 'Late'))
        self.preview(entry(1, 'Early'), entry(2, 'Late'), entry(3, 'Rain'))
        every = self.page.get_by_role('combobox', name='For all templates that match yours')
        early, late = self.action(0, 'Early'), self.action(1, 'Late')
        expect(every).to_have_value('both')
        every.select_option('replace')
        expect(early).to_have_value('replace')
        expect(late).to_have_value('replace')
        expect(self.name_field(0, 'Early')).to_be_hidden()
        late.select_option('skip')
        expect(every).to_have_value('')
        self.assertEqual(every.locator('option:checked').inner_text(), 'Chosen one by one')
        early.select_option('skip')
        expect(every).to_have_value('skip')
        expect(self.page.locator('#importConfirm')).to_be_enabled()
        every.select_option('both')
        expect(self.name_field(1, 'Late')).to_have_value('Late (2)')
        every.select_option('replace')
        self.confirm('Added: 1. Replaced: 2. Skipped: 0.')
        self.assertEqual(self.stored(), [('Early', 'Set body'), ('Late', 'Set body'), ('Rain', 'Set body')])

    def test_the_select_for_all_matching_rows_shows_only_with_several_of_them(self):
        self.seed_own_templates(self.own_template(8, 'Early'), self.own_template(9, 'Late'))
        self.preview(entry(1, 'Early'), entry(3, 'Rain'))
        expect(self.page.locator('#importAllField')).to_be_hidden()
        self.page.locator('#importBack').click()
        self.paste(template_set(entry(1, 'Early'), entry(2, 'Late')))
        expect(self.page.locator('#importAll')).to_have_value('both')
        self.page.locator('#importAll').select_option('skip')
        self.page.locator('#importBack').click()
        self.paste(template_set(entry(1, 'Early'), entry(2, 'Late')))
        expect(self.page.locator('#importAll')).to_have_value('both')
        self.page.locator('#importBack').click()
        self.paste(template_set(entry(3, 'Rain')))
        expect(self.page.locator('#importAllField')).to_be_hidden()


if __name__ == '__main__':
    unittest.main()
