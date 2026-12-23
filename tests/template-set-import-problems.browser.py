"""Browser checks of the problems the preview of the import dialog of template sets shows at the fields of its
rows, and of the warning about unsaved edits; build dist/index.html before running this file."""
import unittest

from playwright.sync_api import expect

from helpers.import_dialog import ImportDialogTestCase, entry

EMPTY = 'Enter a template name.'
TOO_LONG = 'The template name can be at most 80 characters long.'
TAKEN = 'Another template has this name. Change the name to import this one.'


class ProblemTests(ImportDialogTestCase):
    def name_field(self, row, name):
        """The name field of the row of the template name."""
        return self.row(row).get_by_role('textbox', name=f'Name {name}', exact=True)

    def action(self, row, name):
        """The select of what to do with a row that matches the own template name."""
        return self.row(row).get_by_role('combobox', name=f'What to do with “{name}”', exact=True)

    def has_problem(self, row, field, text):
        """Checks that the field is marked invalid and described by the text, which its row shows."""
        expect(field).to_have_attribute('aria-invalid', 'true')
        expect(field).to_have_accessible_description(text)
        expect(self.row(row).locator('.error')).to_have_text(text)

    def has_no_problem(self, row, field):
        """Checks that the field is neither marked invalid nor described, and its row shows no problem."""
        expect(field).not_to_have_attribute('aria-invalid', 'true')
        expect(field).to_have_accessible_description('')
        expect(self.row(row).locator('.error')).to_have_count(0)

    def confirm(self, counts):
        """Presses Import and checks the counts of the summary."""
        self.page.locator('#importConfirm').click()
        expect(self.page.locator('#importCounts')).to_have_text(counts)

    def stored_names(self):
        """The names of the stored own templates, in stored order."""
        return [template['name'] for template in self.stored_own_templates()]

    def test_an_empty_too_long_or_taken_name_shows_at_its_field_and_only_the_other_rows_are_imported(self):
        self.seed_own_templates(self.own_template(9, 'Late'))
        self.preview(entry(1, 'A'), entry(2, 'B'), entry(3, 'C'), entry(4, 'Good'), entry(5, 'good', body='Other'))
        self.has_problem(4, self.name_field(4, 'good'), TAKEN)
        for row, name, typed, problem in ((0, 'A', '   ', EMPTY), (1, 'B', 'x' * 81, TOO_LONG), (2, 'C', ' LATE ', TAKEN)):
            with self.subTest(problem=problem):
                field = self.name_field(row, name)
                self.has_no_problem(row, field)
                field.fill(typed)
                self.has_problem(row, field, problem)
                expect(field).to_have_value(typed)
        self.name_field(1, 'B').fill('x' * 80)
        self.has_no_problem(1, self.name_field(1, 'B'))
        self.name_field(1, 'B').fill('x' * 81)
        self.confirm('Added: 1. Replaced: 0. Skipped: 4.')
        self.assertEqual(self.stored_names(), ['Late', 'Good'])

    def test_a_row_with_a_problem_that_is_unticked_shows_none(self):
        self.preview(entry(1, 'Good'), entry(2, 'good', body='Other'))
        self.has_problem(1, self.name_field(1, 'good'), TAKEN)
        self.row(1).get_by_role('checkbox').uncheck()
        self.has_no_problem(1, self.name_field(1, 'good'))
        self.row(1).get_by_role('checkbox').check()
        self.row(0).get_by_role('checkbox').uncheck()
        self.has_no_problem(1, self.name_field(1, 'good'))

    def test_import_is_disabled_when_the_only_row_has_a_problem(self):
        self.preview(entry(1, 'x' * 81))
        self.has_problem(0, self.name_field(0, 'x' * 81), TOO_LONG)
        expect(self.page.locator('#importConfirm')).to_be_disabled()
        self.name_field(0, 'x' * 81).fill('Short')
        expect(self.page.locator('#importConfirm')).to_be_enabled()

    def test_a_template_replaced_twice_shows_at_the_second_choice_and_the_first_row_is_imported(self):
        self.seed_own_templates(self.own_template(9, 'Late'))
        self.preview(entry(9, 'Late one'), entry(1, 'late'))
        self.action(0, 'Late').select_option('replace')
        self.action(1, 'Late').select_option('replace')
        second = self.action(1, 'Late')
        self.has_problem(1, second, 'Another row already replaces “Late”. Choose something else here.')
        second.select_option('both')
        self.has_no_problem(1, second)
        second.select_option('replace')
        self.confirm('Added: 0. Replaced: 1. Skipped: 1.')
        self.assertEqual(self.stored_names(), ['Late one'])

    def test_a_replacing_row_whose_name_is_taken_offers_its_name_to_change(self):
        self.seed_own_templates(self.own_template(1, 'Mine'), self.own_template(2, 'Other'))
        self.preview(entry(1, 'Other'))
        field = self.name_field(0, 'Other')
        field.fill('Copy of other')
        self.action(0, 'Mine').select_option('replace')
        expect(field).to_have_value('Other')
        self.has_problem(0, field, TAKEN)
        field.fill('Mine now')
        self.has_no_problem(0, field)
        expect(field).to_be_visible()
        self.action(0, 'Mine').select_option('skip')
        expect(field).to_be_hidden()
        self.action(0, 'Mine').select_option('both')
        expect(field).to_have_value('Copy of other')
        self.action(0, 'Mine').select_option('replace')
        expect(field).to_have_value('Mine now')
        self.confirm('Added: 0. Replaced: 1. Skipped: 0.')
        self.assertEqual(self.stored_names(), ['Mine now', 'Other'])


if __name__ == '__main__':
    unittest.main()
