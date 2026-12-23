"""Browser checks of the import dialog of template sets: its source step (menu item, pasted text, chosen and
dropped files, errors, reopening); build dist/index.html before running this file."""
import re
import unittest

from playwright.sync_api import expect

from helpers.browser import URL
from helpers.import_dialog import ImportDialogTestCase, entry, template_set

NOT_SET = 'This is not a template set. Choose another file or paste another text.'


class SourceTests(ImportDialogTestCase):
    def test_pasted_text_of_a_set_shows_a_preview_row_per_template(self):
        self.preview(entry(1, 'Gate code'), entry(2, 'Rain'))
        expect(self.page.locator('#importSource')).to_be_hidden()
        expect(self.rows()).to_have_count(2)
        expect(self.row(0).get_by_role('checkbox', name='Gate code')).to_be_checked()
        expect(self.row(0).locator('.template-state')).to_have_text('New')
        expect(self.row(1).get_by_role('checkbox', name='Rain')).to_be_checked()
        expect(self.page.locator('#importConfirm')).to_be_enabled()
        expect(self.page.locator('#importRead')).to_be_hidden()

    def test_text_that_is_no_set_shows_an_error_and_stays_at_the_source_step(self):
        self.open_import()
        for text in ('', 'hello', '{"templates": []}'):
            with self.subTest(text=text):
                self.paste(text)
                expect(self.page.locator('#importError')).to_have_text(NOT_SET)
                expect(self.page.locator('#importSource')).to_be_visible()
                expect(self.page.locator('#importPreview')).to_be_hidden()
        self.paste(template_set(entry(1, 'Gate code')))
        expect(self.page.locator('#importPreview')).to_be_visible()
        expect(self.page.locator('#importError')).to_have_text('')

    def choose_file(self, text, name='set.json'):
        """Chooses a file of the given name and text in the file input of the source step."""
        self.page.locator('#importFile').set_input_files({'name': name, 'mimeType': 'text/plain', 'buffer': text.encode()})

    def test_a_chosen_file_shows_the_preview_of_its_set(self):
        for name in ('set.json', 'set.txt'):
            with self.subTest(name=name):
                self.open_import()
                self.choose_file('\ufeff' + template_set(entry(1, 'Gate code')), name)
                expect(self.row(0).get_by_role('checkbox', name='Gate code')).to_be_checked()
                self.page.locator('#importCancel').click()
                expect(self.page.locator('#importDialog')).to_be_hidden()

    def test_a_chosen_file_that_is_no_set_or_cannot_be_read_shows_an_error(self):
        self.open_import()
        self.choose_file('hello')
        expect(self.page.locator('#importError')).to_have_text(NOT_SET)
        self.page.evaluate("() => { File.prototype.text = () => Promise.reject(new DOMException('No', 'NotReadableError')); }")
        self.choose_file(template_set(entry(1, 'Gate code')))
        expect(self.page.locator('#importError')).to_have_text('The file could not be read.')
        expect(self.page.locator('#importSource')).to_be_visible()

    def test_a_file_dropped_on_the_dialog_or_its_backdrop_shows_its_preview_without_leaving_the_page(self):
        for at in (None, (5, 5)):
            with self.subTest(at=at):
                self.open_import()
                self.drop_file(template_set(entry(1, 'Gate code')), at)
                expect(self.row(0).get_by_role('checkbox', name='Gate code')).to_be_checked()
                self.page.wait_for_timeout(300)
                self.assertEqual(self.page.url.split('#')[0], URL)
                self.assertEqual(len(self.context.pages), 1)
                self.page.locator('#importCancel').click()

    def test_a_file_dropped_on_the_preview_changes_nothing_and_does_not_leave_the_page(self):
        self.preview(entry(1, 'Gate code'))
        self.drop_file(template_set(entry(2, 'Rain')))
        self.page.wait_for_timeout(300)
        expect(self.rows()).to_have_count(1)
        expect(self.row(0).get_by_role('checkbox', name='Gate code')).to_be_checked()
        self.assertEqual(self.page.url.split('#')[0], URL)

    def test_the_dialog_is_marked_as_a_drop_target_while_a_file_is_dragged_over_its_source_step(self):
        self.open_import()
        dialog = self.page.locator('#importDialog')
        drag = '''([type, inside]) => {
          const data = new DataTransfer();
          data.items.add(new File(['x'], 'set.json'));
          const dialog = document.getElementById('importDialog');
          dialog.dispatchEvent(new DragEvent(type, {dataTransfer: data, cancelable: true, bubbles: true,
            relatedTarget: inside ? document.getElementById('importText') : null}));
        }'''
        for leave in ('dragleave', 'drop'):
            with self.subTest(leave=leave):
                self.page.evaluate(drag, ['dragover', False])
                expect(dialog).to_have_class(re.compile('drop-target'))
                self.page.evaluate(drag, ['dragleave', True])
                expect(dialog).to_have_class(re.compile('drop-target'))
                self.page.evaluate(drag, [leave, False])
                expect(dialog).not_to_have_class(re.compile('drop-target'))

    def is_clean_at_the_source_step(self):
        """Checks that the dialog shows its source step with nothing left from before."""
        expect(self.page.locator('#importSource')).to_be_visible()
        expect(self.page.locator('#importRead')).to_be_visible()
        for hidden in ('#importPreview', '#importConfirm', '#importSummary', '#importClose', '#importBack'):
            expect(self.page.locator(hidden)).to_be_hidden()
        expect(self.page.locator('#importText')).to_have_value('')
        expect(self.page.locator('#importFile')).to_have_value('')
        expect(self.page.locator('#importError')).to_have_text('')

    def test_each_opening_starts_clean_at_the_source_step_also_after_escape(self):
        self.open_import()
        self.is_clean_at_the_source_step()
        self.paste('hello')
        self.page.keyboard.press('Escape')
        self.open_import()
        self.is_clean_at_the_source_step()
        self.paste(template_set(entry(1, 'Gate code')))
        self.page.keyboard.press('Escape')
        self.open_import()
        self.is_clean_at_the_source_step()
        self.choose_file(template_set(entry(1, 'Gate code')))
        expect(self.rows()).to_have_count(1)
        self.page.locator('#importCancel').click()
        self.open_import()
        self.is_clean_at_the_source_step()
        self.choose_file(template_set(entry(1, 'Gate code')))
        expect(self.rows()).to_have_count(1)

    def hold_file_reads(self):
        """Makes every file read wait until release_read answers it."""
        self.page.evaluate('''() => {
          window.testReads = [];
          File.prototype.text = () => new Promise((resolve, reject) => window.testReads.push({resolve, reject}));
        }''')

    def release_read(self, number, name=None):
        """Answers the held read of the number with a set of one template of the name, or fails it without one."""
        self.page.evaluate('''async ([number, text]) => {
          const read = window.testReads[number];
          if (text === null) read.reject(new DOMException('No', 'NotReadableError'));
          else read.resolve(text);
          await new Promise(resolve => setTimeout(resolve, 20));
        }''', [number, None if name is None else template_set(entry(1, name))])

    def test_of_several_files_the_newest_wins_however_late_the_others_finish(self):
        self.open_import()
        self.hold_file_reads()
        self.choose_file('first')
        self.choose_file('second', 'other.json')
        self.release_read(1, 'Newest')
        self.release_read(0, 'Older')
        expect(self.row(0).get_by_role('checkbox', name='Newest')).to_be_visible()

    def test_a_file_that_finishes_after_the_dialog_was_closed_or_reopened_or_text_was_read_is_ignored(self):
        self.open_import()
        self.hold_file_reads()
        self.choose_file('closed')
        self.page.locator('#importCancel').click()
        self.release_read(0, 'Closed')
        self.open_import()
        self.is_clean_at_the_source_step()
        self.choose_file('reopened')
        self.page.keyboard.press('Escape')
        self.open_import()
        self.release_read(1, 'Reopened')
        self.release_read(1)
        self.is_clean_at_the_source_step()
        self.choose_file('pasted over')
        self.paste('hello')
        self.release_read(2, 'Pasted over')
        expect(self.page.locator('#importError')).to_have_text(NOT_SET)
        expect(self.page.locator('#importPreview')).to_be_hidden()

    def test_choose_another_set_returns_to_the_source_step_where_the_same_file_can_be_chosen_again(self):
        self.open_import()
        self.choose_file(template_set(entry(1, 'Gate code')))
        self.page.locator('#importBack').click()
        expect(self.page.locator('#importSource')).to_be_visible()
        expect(self.page.locator('#importPreview')).to_be_hidden()
        self.choose_file(template_set(entry(1, 'Gate code')))
        expect(self.rows()).to_have_count(1)
        self.page.locator('#importBack').click()
        self.paste(template_set(entry(2, 'Rain')))
        expect(self.row(0).get_by_role('checkbox', name='Rain')).to_be_checked()


if __name__ == '__main__':
    unittest.main()
