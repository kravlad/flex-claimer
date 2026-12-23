"""The test case that the browser test files of the template set export dialog share."""
import json

from helpers.browser import STORAGE_KEY, BrowserTestCase


class ExportDialogTestCase(BrowserTestCase):
    """The actions on the export dialog. It holds no tests."""

    def open_export(self):
        """Opens the export dialog with "Export…" in "My templates"."""
        self.page.locator('#typeButton').click()
        group = self.page.locator('#typeMenuList > li > .menu-group').last
        group.focus()
        group.press('ArrowRight')
        self.page.locator('[data-key="own:export"]').press('Enter')

    def seed_own_templates_of(self, name, *templates):
        """Stores the given own templates together with the saved name and reloads the page."""
        self.page.evaluate('([key, value]) => localStorage.setItem(key, value)',
                           [STORAGE_KEY, json.dumps({'name': name, 'ownTemplates': list(templates)})])
        self.page.reload()
        self.open_editor()

    def rows(self):
        """The rows of the export dialog as (name, ticked), in the order shown."""
        rows = self.page.locator('#exportList .template-row').all()
        return [(row.locator('.template-tick').inner_text(), row.get_by_role('checkbox').is_checked()) for row in rows]

    def refuse_clipboard(self):
        """Makes both ways of copying fail; with window.testHold the refusal waits until window.testRelease()."""
        self.page.evaluate('''() => {
          Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {writeText: async () => {
            if (window.testHold) await new Promise(resolve => { window.testRelease = resolve; });
            throw new Error('denied');
          }}});
          document.execCommand = () => false;
        }''')
