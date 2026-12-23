"""Shared harness of the browser tests of the template set import dialog: template sets as literal JSON of the
format, and ImportDialogTestCase with the actions on the dialog. It holds no tests."""
import json
import tempfile
from pathlib import Path

from playwright.sync_api import expect

from helpers.browser import BrowserTestCase

ID = '{:016x}'.format


def entry(number, name, subject='Set subject', body='Set body', **extra):
    """One template of a set, with an id made from number."""
    return {'id': ID(number), 'name': name, 'subject': subject, 'body': body, **extra}


def template_set(*templates, version=1):
    """The JSON text of a template set holding the given entries."""
    return json.dumps({'format': 'flex-claimer-templates', 'version': version, 'templates': list(templates)})


class ImportDialogTestCase(BrowserTestCase):
    """BrowserTestCase with the actions on the import dialog."""

    def open_import(self):
        """Opens the dialog with "Import…" of the type menu."""
        self.page.locator('#typeButton').click()
        group = self.page.locator('#typeMenuList > li > .menu-group').last
        group.focus()
        group.press('ArrowRight')
        self.page.locator('[data-key="own:import"]').press('Enter')
        expect(self.page.locator('#importDialog')).to_be_visible()

    def paste(self, text):
        """Puts text into the text area of the source step and presses the read button."""
        self.page.locator('#importText').fill(text)
        self.page.locator('#importRead').click()

    def preview(self, *templates, **options):
        """Opens the dialog and reads a set of the given entries from pasted text."""
        self.open_import()
        self.paste(template_set(*templates, **options))
        expect(self.page.locator('#importPreview')).to_be_visible()

    def drop_file(self, text, at=None):
        """Drags a file of the given text from outside the browser and drops it at the point at (x, y), the middle
        of the dialog by default, with the browser's own drag and drop, its default actions included."""
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        path = Path(folder.name) / 'set.json'
        path.write_text(text)
        if at is None:
            box = self.page.locator('#importDialog').bounding_box()
            at = (box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
        session = self.context.new_cdp_session(self.page)
        data = {'items': [], 'files': [str(path)], 'dragOperationsMask': 1}
        for kind in ('dragEnter', 'dragOver', 'drop'):
            session.send('Input.dispatchDragEvent', {'type': kind, 'x': at[0], 'y': at[1], 'data': data})
        session.detach()

    def rows(self):
        return self.page.locator('#importList .template-row')

    def row(self, index):
        return self.rows().nth(index)
