"""Browser checks of what the template set export dialog lists, ticks and warns about; build dist/index.html before running this file."""
import unittest

from playwright.sync_api import expect

from helpers.export_dialog import ExportDialogTestCase


class ExportDialogTests(ExportDialogTestCase):
    def test_the_menu_item_opens_the_dialog_with_every_own_template_ticked_in_menu_order(self):
        self.seed_own_templates(self.own_template(1, 'Zebra'), self.own_template(2, '<b>x</b>'), self.own_template(3, 'apple'))
        self.open_export()
        expect(self.page.locator('#exportDialog')).to_be_visible()
        self.assertEqual(self.rows(), [('<b>x</b>', True), ('apple', True), ('Zebra', True)])
        expect(self.page.get_by_role('checkbox', name='apple')).to_be_checked()

    def test_the_editor_button_ticks_only_the_selected_own_template(self):
        self.seed_own_templates(self.own_template(1, 'Zebra'), self.own_template(2, 'apple'))
        self.choose(f'own:{1:016x}')
        self.page.locator('#exportOwnTemplate').click()
        self.assertEqual(self.rows(), [('apple', False), ('Zebra', True)])

    def test_without_own_templates_the_dialog_says_there_is_nothing_to_export(self):
        self.open_export()
        expect(self.page.locator('#exportEmpty')).to_be_visible()
        expect(self.page.locator('#exportContent')).to_be_hidden()
        for button in ('#exportDownload', '#exportShare', '#exportCopy'):
            expect(self.page.locator(button)).to_be_hidden()
        expect(self.page.locator('#exportClose')).to_be_visible()
        expect(self.page.locator('#exportStatus')).to_have_text('')

    def test_the_close_button_and_escape_close_the_dialog(self):
        self.seed_own_templates(self.own_template(1, 'Late'))
        dialog = self.page.locator('#exportDialog')
        self.open_export()
        self.page.locator('#exportClose').click()
        expect(dialog).to_be_hidden()
        self.open_export()
        self.page.keyboard.press('Escape')
        expect(dialog).to_be_hidden()

    def test_a_template_with_unsaved_edits_is_marked_as_exported_with_its_saved_text(self):
        self.seed_own_templates(self.own_template(1, 'Late'), self.own_template(2, 'Early'))
        self.choose(f'own:{1:016x}')
        self.page.locator('#templateBody').fill('Unsaved words')
        self.open_export()
        note = 'Unsaved edits: the saved text goes into the set.'
        rows = self.page.locator('#exportList .template-row')
        expect(rows.filter(has_text='Late')).to_contain_text(note)
        expect(rows.filter(has_text='Early')).not_to_contain_text(note)

    def test_an_unticked_own_base_is_noted_and_can_be_ticked_from_the_note(self):
        base = self.own_template(1, 'Late')
        self.seed_own_templates(base, self.based_on_own(2, 'Late {base}', base))
        self.open_export()
        notes = self.page.locator('#exportBases .notice')
        expect(notes).to_have_count(0)
        box = self.page.get_by_role('checkbox', name='Late', exact=True)
        box.uncheck()
        expect(notes).to_have_count(1)
        expect(notes).to_contain_text('“Late {base}” was made from “Late”, which is not ticked. The text of “Late” is not in the set, '
                                      'and the link to it comes back only in a browser that has “Late”.')
        notes.get_by_role('button', name='Tick “Late”').click()
        expect(box).to_be_checked()
        expect(notes).to_have_count(0)

    def test_the_saved_name_is_noted_with_the_ticked_templates_that_hold_it(self):
        self.seed_own_templates_of('Ivan', self.own_template(1, 'Late', body='Regards, Ivan'), self.own_template(2, 'Ivan gate'),
                                   self.own_template(3, 'Plain', body='Ivanov'))
        self.open_export()
        notice = self.page.locator('#exportNameNotice')
        expect(notice).to_be_visible()
        expect(notice).to_contain_text('Your saved name appears in: Ivan gate, Late.')
        expect(notice).to_contain_text('The name of a template is not changed: rename the template first to keep your name out of it.')
        expect(self.page.get_by_role('checkbox', name='Replace my name with {{name}}')).not_to_be_checked()
        for name in ('Late', 'Ivan gate'):
            self.page.get_by_role('checkbox', name=name, exact=True).uncheck()
        expect(notice).to_be_hidden()

    def test_a_reopened_dialog_starts_clean(self):
        base = self.own_template(1, 'Late')
        self.seed_own_templates_of('Ivan', base, self.based_on_own(2, 'Ivan too', base))
        self.open_export()
        replace = self.page.get_by_role('checkbox', name='Replace my name with {{name}}')
        replace.check()
        self.page.get_by_role('checkbox', name='Late', exact=True).uncheck()
        self.page.keyboard.press('Escape')
        self.open_export()
        expect(replace).not_to_be_checked()
        expect(self.page.locator('#exportBases .notice')).to_have_count(0)
        self.assertEqual(self.rows(), [('Ivan too', True), ('Late', True)])

    def test_a_reopened_dialog_is_scrolled_to_its_top(self):
        self.seed_own_templates(*[self.own_template(number, f'Template {number:02}') for number in range(1, 31)])
        dialog = self.page.locator('#exportDialog')
        self.open_export()
        dialog.evaluate('el => { el.scrollTop = el.scrollHeight; }')
        self.assertGreater(dialog.evaluate('el => el.scrollTop'), 0)
        self.page.keyboard.press('Escape')
        self.open_export()
        self.assertEqual(dialog.evaluate('el => el.scrollTop'), 0)

    def test_with_nothing_ticked_the_actions_are_disabled_and_the_dialog_says_why(self):
        self.seed_own_templates(self.own_template(1, 'Late'))
        self.open_export()
        status = self.page.locator('#exportStatus')
        actions = [self.page.locator(button) for button in ('#exportDownload', '#exportShare', '#exportCopy')]
        box = self.page.get_by_role('checkbox', name='Late')
        box.uncheck()
        expect(status).to_have_text('Tick at least one template.')
        for button in actions:
            expect(button).to_be_disabled()
        box.check()
        expect(status).to_have_text('')
        for button in actions:
            expect(button).to_be_enabled()

    def test_the_dialog_is_in_russian_with_template_names_as_typed(self):
        base = self.own_template(1, '<b>x</b>', body='Regards, Ivan')
        self.seed_own_templates_of('Ivan', base, self.based_on_own(2, 'Late', base))
        self.choose(f'own:{2:016x}')
        self.page.locator('#templateBody').fill('Unsaved words')
        self.page.locator('#language').select_option('ru')
        self.stub_clipboard()
        self.open_export()
        dialog = self.page.locator('#exportDialog')
        self.page.get_by_role('checkbox', name='<b>x</b>', exact=True).uncheck()
        for text in ('Экспорт шаблонов', 'Отмеченные шаблоны войдут в один набор.',
                     'Есть несохранённые правки: в набор войдёт сохранённый текст.',
                     '«Late» сделан из «<b>x</b>», который не отмечен. Текста «<b>x</b>» в наборе нет',
                     'Твоё сохранённое имя встречается в шаблонах: Late.', 'Заменить моё имя на {{name}}'):
            expect(dialog).to_contain_text(text)
        expect(dialog.get_by_role('button', name='Отметить «<b>x</b>»')).to_be_visible()
        for button in ('Скачать', 'Скопировать как текст', 'Закрыть'):
            expect(dialog.get_by_role('button', name=button)).to_be_visible()
        dialog.get_by_role('button', name='Скопировать как текст').click()
        expect(self.page.locator('#exportStatus')).to_have_text('Набор шаблонов скопирован.')
        self.page.get_by_role('checkbox', name='Late').uncheck()
        expect(self.page.locator('#exportStatus')).to_have_text('Отметь хотя бы один шаблон.')
        self.assertEqual(self.page.locator('#exportList b').count(), 0)

    def test_long_names_cause_no_horizontal_overflow_on_a_narrow_screen(self):
        self.page.set_viewport_size({'width': 360, 'height': 740})
        base = self.own_template(1, 'B' * 60, body='Regards, Ivan')
        self.seed_own_templates_of('Ivan', base, self.based_on_own(2, 'N' * 60, base))
        self.refuse_clipboard()
        self.open_export()
        self.page.get_by_role('checkbox', name='B' * 60).uncheck()
        self.page.locator('#exportCopy').click()
        for part in ('#exportBases .notice', '#exportNameNotice', '#exportText'):
            expect(self.page.locator(part)).to_be_visible()
        dialog = self.page.locator('#exportDialog')
        self.assertLessEqual(dialog.evaluate('el => el.scrollWidth - el.clientWidth'), 0)
        for element in dialog.locator('button:visible, textarea, .notice, .template-row').all():
            box = element.bounding_box()
            self.assertLessEqual(box['x'] + box['width'], dialog.bounding_box()['x'] + dialog.bounding_box()['width'])
        self.assertLessEqual(self.page.evaluate('document.documentElement.scrollWidth'), 360)


if __name__ == '__main__':
    unittest.main()
