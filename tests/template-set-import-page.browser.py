"""Browser checks of the import dialog of template sets as a page: its Russian texts and its layout on a narrow
phone; build dist/index.html before running this file."""
import unittest

from playwright.sync_api import expect

from helpers.import_dialog import ImportDialogTestCase, entry, template_set


class PageTests(ImportDialogTestCase):
    def test_every_step_reads_in_russian_and_template_names_stay_as_typed(self):
        self.seed_own_templates(self.own_template(8, 'Late'), self.own_template(9, '<i>Early</i>'),
                                self.own_template(7, 'Same', 'Set subject', 'Set body'))
        self.page.locator('#language').select_option('ru')
        self.choose(f'own:{9:016x}')
        self.page.locator('#templateBody').fill('Unsaved')
        self.open_import()
        self.paste('hello')
        expect(self.page.locator('#importError')).to_have_text('Это не набор шаблонов. Выбери другой файл или вставь другой текст.')
        self.paste(template_set(entry(8, 'Late'), entry(9, '<i>Early</i>'), entry(1, 'Same'), {'id': '2'},
                                entry(3, 'New'), entry(4, 'new', body='Other'), version=2))
        expect(self.page.locator('#importNewer')).to_have_text(
            'Этот набор создан более новой версией страницы. Часть его может отсутствовать.')
        self.assertEqual(self.page.locator('#importList .template-state').all_inner_texts(), [
            'Совпадает с твоим шаблоном «Late»', 'Совпадает с твоим шаблоном «<i>Early</i>»', 'Уже есть',
            'Повреждён: импортировать нельзя.', 'Новый', 'Новый'])
        expect(self.row(3).get_by_role('checkbox', name='Повреждённый шаблон')).to_be_disabled()
        early = self.row(1).get_by_role('combobox', name='Что сделать с «<i>Early</i>»', exact=True)
        self.assertEqual(early.locator('option').all_inner_texts(), ['Оставить оба', 'Заменить', 'Пропустить'])
        expect(self.row(5).get_by_role('textbox', name='Название new', exact=True)).to_have_accessible_description(
            'Это название уже занято. Измени его, чтобы импортировать шаблон.')
        self.row(0).get_by_text('Показать текст').click()
        expect(self.row(0).get_by_text('Тема', exact=True)).to_be_visible()
        expect(self.row(0).get_by_text('Текст письма', exact=True)).to_be_visible()
        early.select_option('replace')
        expect(self.row(1).locator('.notice')).to_have_text('При замене твои несохранённые правки этого шаблона пропадут.')
        self.row(4).get_by_role('textbox').fill('')
        expect(self.row(4).locator('.error')).to_have_text('Введи название шаблона.')
        self.row(4).get_by_role('textbox').fill('x' * 81)
        expect(self.row(4).locator('.error')).to_have_text('Название шаблона может быть не длиннее 80 символов.')
        expect(self.page.locator('#importList i')).to_have_count(0)
        self.page.locator('#importConfirm').click()
        expect(self.page.locator('#importCounts')).to_have_text('Добавлено: 2. Заменено: 1. Пропущено: 3.')

    def assert_fits(self, step):
        """Checks that nothing of the dialog reaches past its sides or the sides of the viewport."""
        outside = self.page.evaluate('''() => {
          const dialog = document.getElementById('importDialog'), box = dialog.getBoundingClientRect();
          const outside = [...dialog.querySelectorAll('*')].filter(node => !node.closest('option')).filter(node => {
            const {left, right, width} = node.getBoundingClientRect();
            return width && (left < box.left - 0.5 || right > box.right + 0.5);
          }).map(node => node.tagName + '#' + node.id + '.' + node.className);
          if (box.left < 0 || box.right > 360) outside.push('dialog');
          if (dialog.scrollWidth > dialog.clientWidth) outside.push('dialog scrolls sideways');
          if (document.documentElement.scrollWidth > 360) outside.push('page scrolls sideways');
          return outside;
        }''')
        self.assertEqual(outside, [], step)

    def test_no_step_overflows_a_360_px_wide_screen(self):
        long = 'W' * 80
        self.page.set_viewport_size({'width': 360, 'height': 640})
        self.seed_own_templates(self.own_template(8, long), self.own_template(9, 'Late'))
        self.choose(f'own:{9:016x}')
        self.page.locator('#templateBody').fill('Unsaved')
        self.open_import()
        self.assert_fits('source')
        self.paste(template_set(entry(8, long, 'S' * 300, 'B' * 300), entry(9, 'Late'), entry(1, long + 'x'),
                                {'id': '2', 'name': long}, version=2))
        self.row(1).get_by_role('combobox').select_option('replace')
        for summary in self.page.locator('#importList summary').all():
            summary.click()
        expect(self.row(2).locator('.error')).to_be_visible()
        expect(self.row(1).locator('.notice')).to_be_visible()
        self.assert_fits('preview')
        self.row(0).get_by_role('textbox').fill('M' * 80)
        self.page.locator('#importConfirm').click()
        expect(self.page.locator('#importedList')).to_contain_text('M' * 80)
        self.assert_fits('summary')


if __name__ == '__main__':
    unittest.main()
