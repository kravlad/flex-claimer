"""Browser checks of the summary of the import dialog of template sets: the counts, the names that lead to the
templates, the double tap on "Import" and storage failure; build dist/index.html before running this file."""
import unittest

from playwright.sync_api import expect

from helpers.import_dialog import ID, ImportDialogTestCase, entry


class SummaryTests(ImportDialogTestCase):
    def import_set(self, *templates):
        """Imports a set of the given entries as previewed and waits for the summary."""
        self.preview(*templates)
        self.page.locator('#importConfirm').click()
        expect(self.page.locator('#importSummary')).to_be_visible()

    def names(self):
        """The buttons of the summary that name the imported templates."""
        return self.page.locator('#importedList').get_by_role('button')

    def test_the_summary_counts_the_rows_and_names_the_imported_templates_as_typed(self):
        self.seed_own_templates(self.own_template(8, 'Late'), self.own_template(9, 'Same', 'Set subject', 'Set body'))
        self.preview(entry(1, 'Zed <b>x</b>'), entry(2, 'Late'), entry(3, 'Same'), {'id': '4'}, entry(5, 'Rain'))
        self.row(1).get_by_role('combobox').select_option('replace')
        self.page.locator('#importConfirm').click()
        expect(self.page.locator('#importCounts')).to_have_text('Added: 2. Replaced: 1. Skipped: 2.')
        expect(self.names()).to_have_text(['Late', 'Rain', 'Zed <b>x</b>'])
        expect(self.page.locator('#importedList b')).to_have_count(0)
        self.page.locator('#importClose').click()
        self.open_import()
        expect(self.page.locator('#importSource')).to_be_visible()
        expect(self.page.locator('#importSummary')).to_be_hidden()

    def test_a_name_in_the_summary_closes_the_dialog_and_selects_its_template(self):
        self.import_set(entry(1, 'Gate code', 'Gate subject', 'Gate body'), entry(2, 'Rain'))
        self.assertEqual(self.page.locator('#type').input_value(), 'custom')
        self.names().filter(has_text='Gate code').click()
        expect(self.page.locator('#importDialog')).to_be_hidden()
        self.assertEqual(self.page.locator('#type').input_value(), f'own:{ID(1)}')
        expect(self.page.locator('#typeButtonText')).to_have_text('Gate code')
        self.assertEqual(self.editor_text(), ('Gate subject', 'Gate body'))
        expect(self.page.locator('#body')).to_have_value('Gate body\n\nThank you,')
        expect(self.page.locator(f'[data-key="own:{ID(1)}"]')).to_have_attribute('aria-checked', 'true')

    def test_the_name_of_the_selected_template_only_closes_the_dialog(self):
        self.seed_own_templates(self.own_template(9, 'Late', 'My subject', 'My body'))
        self.choose(f'own:{ID(9)}')
        self.page.locator('#body').fill('Typed by me')
        self.preview(entry(9, 'Later', 'My subject', 'My body'))
        self.row(0).get_by_role('combobox').select_option('replace')
        self.page.locator('#importConfirm').click()
        self.names().click()
        expect(self.page.locator('#importDialog')).to_be_hidden()
        # Selecting it again would report a changed template over the manual edits.
        expect(self.page.locator('#pendingNotice')).to_be_hidden()
        expect(self.page.locator('#body')).to_have_value('Typed by me')

    def tap_again(self, button):
        """Makes the second click of a double click or double tap land on the button."""
        box = button.bounding_box()
        self.page.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
        self.page.mouse.down(click_count=2)
        self.page.mouse.up(click_count=2)

    def test_a_double_tap_on_import_imports_once_and_its_second_tap_presses_nothing_of_the_summary(self):
        self.preview(entry(1, 'Gate code'))
        self.page.locator('#importConfirm').dblclick()
        expect(self.page.locator('#importCounts')).to_have_text('Added: 1. Replaced: 0. Skipped: 0.')
        for button in (self.page.locator('#importClose'), self.names()):
            self.tap_again(button)
            expect(self.page.locator('#importDialog')).to_be_visible()
        self.assertEqual(self.page.locator('#type').input_value(), 'custom')
        self.assertEqual([template['name'] for template in self.stored_own_templates()], ['Gate code'])
        self.page.locator('#importClose').press('Enter')
        expect(self.page.locator('#importDialog')).to_be_hidden()

    def test_import_runs_once_however_fast_its_button_is_activated_again(self):
        self.preview(entry(1, 'Gate code'))
        # As a held Enter key may do, before the focus has left the hidden button.
        self.page.locator('#importConfirm').evaluate('button => { button.click(); button.click(); }')
        expect(self.page.locator('#importCounts')).to_have_text('Added: 1. Replaced: 0. Skipped: 0.')
        expect(self.names()).to_have_text(['Gate code'])

    def test_without_browser_storage_the_templates_are_imported_for_this_page_only_and_the_summary_says_so(self):
        self.page.add_init_script("Storage.prototype.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); };")
        self.page.reload()
        self.import_set(entry(1, 'Gate code'))
        expect(self.page.locator('#importUnsaved')).to_be_visible()
        expect(self.page.locator('#importUnsaved')).to_have_text(
            'Browser storage is unavailable, so the imported templates work only until the page is closed.')
        self.assertEqual(self.own_menu_names(), ['Gate code'])
        self.page.reload()
        self.assertEqual(self.own_menu_names(), [])


if __name__ == '__main__':
    unittest.main()
