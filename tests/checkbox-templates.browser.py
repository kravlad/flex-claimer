"""Browser checks of checkboxes that a driver's own template declares: their labels, the group of which one field must
be filled, a field whose kind the editor changes, and how they travel in saved, exported and linked templates; build
dist/index.html before running this file."""
import unittest

from playwright.sync_api import expect

from helpers.browser import URL
from helpers.export_dialog import ExportDialogTestCase
from helpers.import_dialog import ImportDialogTestCase


class CheckboxTemplateTests(ExportDialogTestCase, ImportDialogTestCase):
    """The tests start on "Other issue" with the editor open (see BrowserTestCase)."""

    def apply(self, body):
        """Replaces the template of the editor with a fixed subject and the body."""
        self.page.locator('#templateSubject').fill('Request')
        self.page.locator('#templateBody').fill(body)

    def test_a_group_without_both_a_checkbox_and_details_asks_for_one_of_its_fields(self):
        cases = {
            'a checkbox without details': '{{#if any:check:gate "Gate closed"}}The gate was closed.{{/if}} {{any:code}}',
            'details without a checkbox': '{{any:details}} {{any:code}}',
        }
        messages = {'en': 'Fill in at least one of these fields.', 'ru': 'Заполни хотя бы одно из этих полей.'}
        for case, body in cases.items():
            self.apply(body)
            for language, message in messages.items():
                with self.subTest(case=case, language=language):
                    self.page.locator('#language').select_option(language)
                    self.page.locator('#createEmail').click()
                    self.assertIsNone(self.page.evaluate('window.testMailto || null'))
                    self.assertEqual(self.page.locator('#error').inner_text(), message)

    def test_a_checkbox_shows_its_label_or_without_one_the_name_of_its_variable_as_the_editor_changes_it(self):
        # "Copy" is a text of the page with a translation; as a variable name it stays as written.
        cases = [('"Minor delay"', 'gate', 'Minor delay', 'Небольшое опоздание'),
                 ('', 'gate', 'gate', 'gate'),
                 ('"The gate was closed"', 'gate', 'The gate was closed', 'The gate was closed'),
                 # The name of a member that every JavaScript object has is not a translation.
                 ('"constructor"', 'gate', 'constructor', 'constructor'),
                 ('', 'Copy', 'Copy', 'Copy')]
        label = self.page.locator('#customFields label:visible')
        for written, variable, english, russian in cases:
            with self.subTest(label=written, variable=variable):
                self.page.locator('#language').select_option('en')
                self.apply('{{#if check:' + variable + ' ' + written + '}}Shut.{{/if}}')
                expect(label).to_have_text(english)
                self.page.locator('#language').select_option('ru')
                expect(label).to_have_text(russian)

    def test_a_required_first_field_of_the_group_keeps_its_own_message(self):
        self.apply('{{req:code}} {{any:code}} {{any:details}}')
        self.page.locator('#createEmail').click()
        self.assertEqual(self.page.locator('#error').inner_text(), 'Fill in at least one of these fields.')
        message = self.page.locator('#customFieldInput-code').evaluate('el => el.validationMessage')
        self.assertEqual(message, 'Fill in this required field.')

    def test_the_editor_tells_why_a_checkbox_is_declared_wrongly(self):
        cases = {
            '{{check:gate}}': 'Checkbox outside a condition: {{check:gate}}',
            '{{#if check:date}}x{{/if}}': 'Checkbox on a standard variable: {{#if check:date}}',
            '{{#if check:gate}}x{{/if}} {{gate}}': 'Both a checkbox and a text field: gate',
            '{{#if check:gate "A"}}x{{/if}}{{#if check:gate "B"}}y{{/if}}': 'Conflicting checkbox labels: gate',
        }
        for body, message in cases.items():
            with self.subTest(body):
                self.apply(body)
                self.assertEqual(self.page.locator('#templateStatus').inner_text(), message)
                expect(self.page.locator('#saveAsTemplate')).to_be_disabled()

    def test_a_field_whose_kind_the_editor_changes_starts_empty(self):
        field = self.page.locator('#customFieldInput-gate')
        body = self.page.locator('#body')
        self.apply('Note: {{gate}}')
        field.fill('closed')
        self.apply('{{#if check:gate}}The gate was closed.{{/if}}')
        expect(field).to_have_attribute('type', 'checkbox')
        expect(field).not_to_be_checked()
        self.assertNotIn('The gate was closed.', body.input_value())
        field.check()
        self.assertIn('The gate was closed.', body.input_value())
        # The tick does not become text, and the new input counts as not edited, so it takes the template's default.
        self.apply('Note: {{gate "open"}}')
        expect(field).to_have_attribute('type', 'text')
        expect(field).to_have_value('open')
        self.assertIn('Note: open', body.input_value())

    def test_a_saved_exported_and_imported_template_keeps_its_checkboxes(self):
        def assert_checkboxes():
            """The fields of the selected template are those of the late-delivery one, the reasons as checkboxes."""
            expect(self.page.locator('#customFields label:visible')).to_have_text(
                ['Minor delay', 'Traffic congestion', 'Nighttime block'])
            self.page.locator('#customFieldInput-traffic').check()
            self.assertIn('There was heavy traffic congestion', self.page.locator('#body').input_value())

        self.choose('lateReasons')
        self.answer_dialogs('My reasons')
        self.page.locator('#saveAsTemplate').click()
        expect(self.page.locator('#typeButtonText')).to_have_text('My reasons')
        assert_checkboxes()
        self.open_export()
        with self.page.expect_download() as info:
            self.page.locator('#exportDownload').click()
        path = info.value.path()

        self.page.evaluate('localStorage.clear()')
        self.open_link(self.page, URL)
        self.open_import()
        self.page.locator('#importFile').set_input_files(path)
        self.page.locator('#importConfirm').click()
        expect(self.page.locator('#importCounts')).to_have_text('Added: 1. Replaced: 0. Skipped: 0.')
        self.page.locator('#importClose').click()
        self.choose(f'own:{self.stored_own_templates()[0]["id"]}')
        assert_checkboxes()

    def test_a_link_with_an_edited_checkbox_template_opens_with_the_same_tick_and_email(self):
        self.apply('{{#if check:gate "Gate closed"}}The gate was shut.{{/if}}{{#if check:dog "Loose dog"}}A dog.{{/if}}')
        self.page.locator('#customFieldInput-gate').check()
        self.stub_clipboard()
        link = self.copied_by('copyShareLink')
        page = self.new_page()
        page.goto(link)
        expect(page.locator('#body')).to_have_value(self.page.locator('#body').input_value())
        expect(page.get_by_role('checkbox', name='Gate closed', exact=True)).to_be_checked()
        expect(page.get_by_role('checkbox', name='Loose dog', exact=True)).not_to_be_checked()


if __name__ == '__main__':
    unittest.main()
