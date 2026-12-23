"""Browser checks of the preview of the import dialog of template sets: the warnings about the set and the rows
with their states, texts and ticks; build dist/index.html before running this file."""
import unittest

from playwright.sync_api import expect

from helpers.import_dialog import ImportDialogTestCase, entry, template_set


class PreviewTests(ImportDialogTestCase):
    def test_a_newer_set_shows_the_warning_and_its_templates(self):
        self.preview(entry(1, 'Gate code'), version=2)
        expect(self.page.locator('#importNewer')).to_be_visible()
        expect(self.page.locator('#importNewer')).to_have_text(
            'This template set was made by a newer version of the page. Part of it may be missing.')
        expect(self.rows()).to_have_count(1)
        expect(self.page.locator('#importConfirm')).to_be_enabled()
        self.page.locator('#importBack').click()
        self.paste(template_set(entry(1, 'Gate code')))
        expect(self.page.locator('#importNewer')).to_be_hidden()

    def test_an_empty_set_says_so_and_cannot_be_imported(self):
        self.preview()
        expect(self.page.locator('#importEmpty')).to_be_visible()
        expect(self.page.locator('#importEmpty')).to_have_text('This template set holds no templates.')
        expect(self.rows()).to_have_count(0)
        expect(self.page.locator('#importConfirm')).to_be_disabled()
        self.page.locator('#importBack').click()
        self.paste(template_set(entry(1, 'Gate code')))
        expect(self.page.locator('#importEmpty')).to_be_hidden()
        expect(self.page.locator('#importConfirm')).to_be_enabled()

    def seed_and_preview_every_state(self):
        """Previews a set with one template already there, one matching, two damaged and one new."""
        self.seed_own_templates(self.own_template(10, 'Gate code', 'Gate', 'Code?'), self.own_template(11, 'Mine'))
        self.preview(entry(1, 'gate CODE', 'Gate', 'Code?'), entry(2, 'Mine'),
                     {'id': '3', 'name': ' Broken '}, {'id': '4'},
                     entry(5, '<b>x</b>', '<i>s</i> {{station}}', 'one\n<img src=x onerror=alert(1)>  two'))

    def test_each_row_shows_name_and_state_and_only_rows_that_can_be_imported_are_ticked_or_tickable(self):
        self.seed_and_preview_every_state()
        damaged = 'Damaged: it cannot be imported.'
        expected = [('gate CODE', 'Already there', False), ('Mine', 'Matches your template “Mine”', True),
                    ('Broken', damaged, False), ('Damaged template', damaged, False), ('<b>x</b>', 'New', True)]
        expect(self.rows()).to_have_count(len(expected))
        for index, (name, state, ticked) in enumerate(expected):
            with self.subTest(name=name):
                tick = self.row(index).get_by_role('checkbox', name=name, exact=True)
                expect(self.row(index).locator('.template-state')).to_have_text(state)
                expect(tick).to_be_checked(checked=ticked)
                expect(tick).to_be_enabled(enabled=ticked)

    def test_the_subject_and_body_of_a_template_expand_as_plain_text(self):
        self.seed_and_preview_every_state()
        row = self.row(4)
        texts = row.locator('.template-text')
        expect(texts.first).to_be_hidden()
        row.get_by_text('Show text').click()
        self.assertEqual(texts.all_inner_texts(), ['<i>s</i> {{station}}', 'one\n<img src=x onerror=alert(1)>  two'])
        expect(row.get_by_text('Subject', exact=True)).to_be_visible()
        expect(row.get_by_text('Email body', exact=True)).to_be_visible()
        expect(self.page.locator('#importList b, #importList i, #importList img')).to_have_count(0)
        expect(self.row(0).locator('details')).to_have_count(1)
        expect(self.row(2).locator('details')).to_have_count(0)


if __name__ == '__main__':
    unittest.main()
