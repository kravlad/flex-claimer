"""Browser checks of how a template set leaves the export dialog (download, share, copy);
build dist/index.html before running this file."""
import json
import unittest
from datetime import datetime
from pathlib import Path

from playwright.sync_api import expect

from helpers.export_dialog import ExportDialogTestCase


def template_set(*templates):
    """The content of a version 1 template set of the given templates."""
    return {'format': 'flex-claimer-templates', 'version': 1, 'templates': list(templates)}

# Stubs navigator.share and navigator.canShare before the page's scripts run. window.testShares keeps each shared file's
# name, type and text; window.testShareError names the DOMException the next share rejects with, and window.testHold
# keeps it pending until window.testRelease() is called. canShare accepts what window.testCanShare says.
SHARE_STUB = '''
window.testShares = [];
window.testShareError = null;
window.testHold = false;
window.testAsked = [];
navigator.canShare = data => {
  window.testAsked.push(data.files.map(file => [file.name, file.type]));
  return window.testCanShare !== false;
};
navigator.share = async data => {
  const [file] = data.files;
  window.testCalls = (window.testCalls || 0) + 1;
  window.testShares.push({name: file.name, type: file.type, text: await file.text()});
  if (window.testHold) await new Promise(resolve => { window.testRelease = resolve; });
  if (window.testShareError) throw new DOMException('stub', window.testShareError);
};
'''


class ExportShareTests(ExportDialogTestCase):
    def open_export_with_share(self, *templates):
        """Reloads the page with the stubbed share menu and the given own templates, and opens the dialog."""
        self.page.clock.set_fixed_time(datetime(2026, 3, 5, 12))
        self.page.add_init_script(SHARE_STUB)
        self.seed_own_templates(*templates)
        self.open_export()

    def test_share_hands_the_set_to_the_share_menu_as_a_text_file(self):
        late = self.own_template(1, 'Late')
        self.open_export_with_share(late)
        self.page.locator('#exportDialog').get_by_role('button', name='Share').click()
        expect(self.page.locator('#exportStatus')).to_have_text('Template set shared.')
        [shared] = self.page.evaluate('window.testShares')
        self.assertEqual((shared['name'], shared['type']), ('flex-claimer-templates-2026-03-05.txt', 'text/plain'))
        self.assertEqual(json.loads(shared['text']), template_set(late))

    def test_no_share_button_where_the_browser_cannot_share_the_file(self):
        share = self.page.locator('#exportShare')
        self.open_export_with_share(self.own_template(1, 'Late'))
        expect(share).to_be_visible()
        self.assertEqual(self.page.evaluate('window.testAsked'), [[['flex-claimer-templates-2026-03-05.txt', 'text/plain']]])
        self.page.keyboard.press('Escape')
        self.page.evaluate('window.testCanShare = false')
        self.open_export()
        expect(self.page.locator('#exportDownload')).to_be_visible()
        expect(share).to_be_hidden()
        self.page.keyboard.press('Escape')
        self.page.evaluate('delete navigator.canShare')
        self.open_export()
        expect(share).to_be_hidden()

    def test_a_cancelled_share_is_silent_and_another_failure_is_reported(self):
        self.open_export_with_share(self.own_template(1, 'Late'))
        share, status = self.page.locator('#exportShare'), self.page.locator('#exportStatus')
        self.page.evaluate("window.testShareError = 'AbortError'")
        share.click()
        self.page.wait_for_function('window.testShares.length === 1')
        expect(status).to_have_text('')
        self.page.evaluate("window.testShareError = 'NotAllowedError'")
        share.click()
        expect(status).to_have_text('Sharing is unavailable. Download the template set or copy it as text.')

    def test_taps_while_a_share_is_pending_are_ignored(self):
        self.open_export_with_share(self.own_template(1, 'Late'))
        share = self.page.locator('#exportShare')
        self.page.evaluate('window.testHold = true')
        share.click()
        self.page.wait_for_function('window.testRelease !== undefined')
        share.click()
        self.assertEqual(self.page.evaluate('window.testCalls'), 1)
        self.page.evaluate('window.testHold = false; window.testRelease();')
        expect(self.page.locator('#exportStatus')).to_have_text('Template set shared.')
        share.click()
        self.page.wait_for_function('window.testShares.length === 2')

    def test_a_share_that_ends_after_a_change_or_a_close_leaves_no_stale_status(self):
        self.open_export_with_share(self.own_template(1, 'Late'))
        share, status = self.page.locator('#exportShare'), self.page.locator('#exportStatus')
        box = self.page.get_by_role('checkbox', name='Late')

        def pending_share():
            """Taps "Share" and leaves the share pending."""
            self.page.evaluate('window.testHold = true; delete window.testRelease;')
            share.click()
            self.page.wait_for_function('window.testRelease !== undefined')

        def release():
            """Ends the pending share and gives the page time to react."""
            self.page.evaluate('window.testHold = false; window.testRelease();')
            self.page.wait_for_timeout(100)

        pending_share()
        box.uncheck()
        release()
        expect(status).to_have_text('Tick at least one template.')
        box.check()
        pending_share()
        self.page.keyboard.press('Escape')
        self.open_export()
        release()
        expect(status).to_have_text('')


class ExportDownloadTests(ExportDialogTestCase):
    def download(self):
        """Selects "Download" and returns the file name and the parsed content of the downloaded file."""
        with self.page.expect_download() as info:
            self.page.locator('#exportDownload').click()
        download = info.value
        return download.suggested_filename, json.loads(Path(download.path()).read_text())

    def test_download_saves_the_ticked_templates_as_a_dated_json_file(self):
        self.page.clock.install(time=datetime(2026, 3, 5, 12))
        late, early = self.own_template(1, 'Late', body='Regards, Ivan'), self.own_template(2, 'Early')
        self.seed_own_templates(late, early)
        self.page.evaluate('''() => {
          const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
          window.testBlobs = []; window.testRevoked = 0;
          URL.createObjectURL = blob => { window.testBlobs.push(blob.type); return create(blob); };
          URL.revokeObjectURL = url => { window.testRevoked++; revoke(url); };
        }''')
        self.open_export()
        self.page.get_by_role('checkbox', name='Early').uncheck()
        self.assertEqual(self.download(), ('flex-claimer-templates-2026-03-05.json', template_set(late)))
        expect(self.page.locator('#exportStatus')).to_have_text('The download of the template set has started.')
        self.assertEqual(self.page.evaluate('window.testBlobs'), ['application/json'])
        # The browser may ask the driver before it reads the file, so the link must outlive the click.
        self.page.clock.run_for(10000)
        self.assertEqual(self.page.evaluate('window.testRevoked'), 0)
        self.page.clock.run_for(60000)
        self.assertEqual(self.page.evaluate('window.testRevoked'), 1)

    def test_unsaved_edits_stay_out_of_the_set(self):
        late = self.own_template(1, 'Late')
        self.seed_own_templates(late)
        self.choose(f'own:{1:016x}')
        self.page.locator('#templateBody').fill('Unsaved words')
        self.page.locator('#exportOwnTemplate').click()
        self.assertEqual(self.download()[1], template_set(late))
        self.assertEqual(self.page.locator('#templateBody').input_value(), 'Unsaved words')
        self.assertEqual(self.stored_own_templates(), [late])

    def test_the_saved_name_is_replaced_only_while_the_choice_is_ticked(self):
        late = self.own_template(1, 'Late', body='Regards, Ivan')
        self.seed_own_templates_of('Ivan', late)
        self.open_export()
        replace = self.page.get_by_role('checkbox', name='Replace my name with {{name}}')
        self.assertEqual(self.download()[1], template_set(late))
        replace.check()
        self.assertEqual(self.download()[1], template_set({**late, 'body': 'Regards, {{name}}'}))
        self.page.keyboard.press('Escape')
        self.open_export()
        self.assertEqual(self.download()[1], template_set(late))


class ExportCopyTests(ExportDialogTestCase):
    def test_copy_as_text_puts_the_set_on_the_clipboard(self):
        late = self.own_template(1, 'Late')
        self.seed_own_templates(late)
        self.stub_clipboard()
        self.open_export()
        self.page.locator('#exportDialog').get_by_role('button', name='Copy as text').click()
        expect(self.page.locator('#exportStatus')).to_have_text('Template set copied.')
        expect(self.page.locator('#exportText')).to_be_hidden()
        self.assertEqual(json.loads(self.page.evaluate('window.testCopied')), template_set(late))

    def test_a_refused_copy_offers_the_selected_set_until_the_ticks_or_the_name_choice_change(self):
        late = self.own_template(1, 'Late', body='Regards, Ivan')
        self.seed_own_templates_of('Ivan', late, self.own_template(2, 'Early'))
        self.refuse_clipboard()
        self.open_export()
        text, status = self.page.locator('#exportText'), self.page.locator('#exportStatus')
        copy = self.page.locator('#exportCopy')
        offered = 'The text is selected. Copy it using the menu or Ctrl/Cmd+C.'
        copy.click()
        expect(status).to_have_text(offered)
        expect(text).to_be_focused()
        self.assertEqual(json.loads(text.input_value()), template_set(late, self.own_template(2, 'Early')))
        self.assertTrue(text.evaluate('el => el.selectionStart === 0 && el.selectionEnd === el.value.length'))
        self.page.get_by_role('checkbox', name='Early').uncheck()
        expect(text).to_be_hidden()
        expect(status).to_have_text('')
        copy.click()
        expect(text).to_be_visible()
        self.page.get_by_role('checkbox', name='Replace my name with {{name}}').check()
        expect(text).to_be_hidden()
        expect(status).to_have_text('')
        copy.click()
        expect(text).to_be_visible()
        self.page.keyboard.press('Escape')
        self.open_export()
        expect(text).to_be_hidden()
        expect(status).to_have_text('')

    def test_a_copy_that_fails_after_a_change_offers_no_stale_set(self):
        self.seed_own_templates(self.own_template(1, 'Late'), self.own_template(2, 'Early'))
        self.refuse_clipboard()
        self.open_export()
        self.page.evaluate('window.testHold = true')
        self.page.locator('#exportCopy').click()
        self.page.get_by_role('checkbox', name='Early').uncheck()
        self.page.evaluate('window.testRelease()')
        self.page.wait_for_timeout(100)
        expect(self.page.locator('#exportText')).to_be_hidden()
        expect(self.page.locator('#exportStatus')).to_have_text('')


if __name__ == '__main__':
    unittest.main()
