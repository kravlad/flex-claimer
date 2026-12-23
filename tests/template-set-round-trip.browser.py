"""Browser check of a whole trip of a template set: downloaded from one browser and imported into an empty one, and
read there a second time; build dist/index.html before running this file."""
import unittest

from playwright.sync_api import expect

from helpers.browser import URL
from helpers.export_dialog import ExportDialogTestCase
from helpers.import_dialog import ImportDialogTestCase


class RoundTripTests(ExportDialogTestCase, ImportDialogTestCase):
    def test_a_downloaded_set_brings_the_same_templates_and_bases_to_an_empty_browser(self):
        gate = self.own_template(1, 'Ворота <b>', 'Gate {{station}}', 'Line one\nI am {{name "Ann"}}')
        late = self.based_on_builtin(2, 'Late', self.page.locator('#type').input_value())
        copy = {**self.based_on_own(3, 'Copy', gate), 'body': 'Another text'}
        copy['base']['hidden'] = {'subject': 'Hidden', 'body': 'Hidden body'}
        self.seed_own_templates(copy, gate, late)
        stored = self.stored_own_templates()
        self.open_export()
        with self.page.expect_download() as info:
            self.page.locator('#exportDownload').click()
        path = info.value.path()

        self.page.evaluate('localStorage.clear()')
        self.open_link(self.page, URL)
        self.open_import()
        self.page.locator('#importFile').set_input_files(path)
        expect(self.page.locator('#importList .template-state')).to_have_text(['New'] * 3)
        self.page.locator('#importConfirm').click()
        expect(self.page.locator('#importCounts')).to_have_text('Added: 3. Replaced: 0. Skipped: 0.')
        self.assertEqual(self.stored_own_templates(), stored)
        self.page.locator('#importClose').click()

        self.open_import()
        self.page.locator('#importFile').set_input_files(path)
        expect(self.page.locator('#importList .template-state')).to_have_text(['Already there'] * 3)
        expect(self.page.locator('#importConfirm')).to_be_disabled()


if __name__ == '__main__':
    unittest.main()
