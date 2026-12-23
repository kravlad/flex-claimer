"""Browser checks of the "Clear" button: when it shows, when it asks first, what it resets and what it keeps; build
dist/index.html before running this file."""
import unittest

from playwright.sync_api import expect

from helpers.browser import URL
from helpers.empty_start import EmptyStartTestCase


class ClearTestCase(EmptyStartTestCase):
    """The actions the tests of the button share; it holds no tests."""

    def button(self):
        """The "Clear" button."""
        return self.page.locator('#clearDraft')

    def page_state(self):
        """Everything the page shows and holds: its visible text, the menu, each control, the editor and the address."""
        return self.page.evaluate('''() => ({
          text: document.querySelector('main').innerText,
          menu: [...document.querySelectorAll('#typeMenuList .menu-entry')].map(entry => [entry.textContent, entry.ariaChecked]),
          controls: [...document.querySelectorAll('main input, main select, main textarea')]
            .map(control => [control.id, control.value, control.checked, control.validationMessage]),
          messages: [...document.querySelectorAll('.status, .error')].map(message => message.textContent),
          editor: document.getElementById('templateEditor').open,
          address: location.href,
        })''')

    def fill_everything(self):
        """Opens a share link with a notice (its built-in template has changed) and changes whatever Clear resets."""
        self.open_link(self.page, self.make_link({'template': {'key': 'custom', 'builtin': '01234567'}}))
        expect(self.page.locator('#linkNotice')).to_be_visible()
        self.open_editor()
        self.page.locator('#templateBody').fill('On {{date}} at {{station}}, {{weekday "Monday"}}. {{name}}')
        self.page.locator('#date').fill('2026-10-01')
        self.page.locator('#station').fill('DAX5')
        self.page.locator('#customFieldInput-weekday').fill('Friday')
        self.page.locator('#body').fill('My own words')
        self.page.locator('#templateSubject').fill('Another subject')
        self.page.locator('#sendSupport').uncheck()
        self.page.locator('#sendJeff').check()
        self.page.locator('#createEmail').click()
        self.assertTrue(self.page.locator('#pendingNotice').is_visible())
        self.assertNotEqual(self.page.locator('#error').inner_text(), '')
        self.address_state('state => state.recipients.jeff')


class ClearButtonTests(ClearTestCase):
    """When "Clear" shows."""
    def test_the_button_shows_only_while_there_is_something_to_clear(self):
        """A chosen template, text or a recipient each shows "Clear", and taking it back hides it."""
        self.open_fresh({'name': 'Ann Driver', 'ownTemplates': [self.own_template(1, 'Mine')]})
        self.assertFalse(self.button().is_visible())

        def delete_template():
            """Takes back the choice of the own template by deleting it, as it has no base template."""
            self.open_editor()
            self.page.locator('#deleteOwnTemplate').click()
        reasons = {
            'template': (lambda: self.choose(f'own:{1:016x}'), delete_template),
            'email': (lambda: self.page.locator('#body').fill('Hello'), lambda: self.page.locator('#body').fill('')),
            'recipient': (lambda: self.page.locator('#sendJeff').check(), lambda: self.page.locator('#sendJeff').uncheck()),
        }
        for case, (enter, take_back) in reasons.items():
            with self.subTest(case):
                enter()
                self.assertTrue(self.button().is_visible())
                self.assertEqual(self.button().inner_text(), 'Clear')
                take_back()
                self.assertFalse(self.button().is_visible())

    def test_the_button_follows_an_opened_link(self):
        """A link with a template, field, edit or recipient shows the button; an empty or unreadable one does not."""
        recipients = {'support': True, 'jeff': True, 'custom': False, 'address': ''}
        reasons = {
            'template': {'template': {'key': 'custom', 'builtin': '01234567'}},
            'field': {'fields': {'date': '2026-10-01'}},
            'email': {'edits': {'subject': 'By hand', 'body': ''}},
            'recipients': {'recipients': recipients},
        }
        for case, state in reasons.items():
            with self.subTest(case):
                self.open_fresh(address=self.make_link(state))
                expect(self.button()).to_be_visible()
        for case, address in {'nothing in it': self.make_link({}), 'unreadable': URL + '#v1.broken'}.items():
            with self.subTest(case):
                self.open_fresh(address=address)
                self.page.wait_for_timeout(300)
                self.assertFalse(self.button().is_visible())


class ClearResetTests(ClearTestCase):
    """What "Clear" resets and what it keeps."""
    def test_clear_returns_the_page_to_the_empty_start_and_a_reload_keeps_it(self):
        """The page equals its first state, with focus on the type button and no new history entry."""
        self.open_fresh({'name': 'Ann Driver', 'addresses': {'custom': 'mine@example.com'}, 'ownTemplates': [self.own_template(1, 'Mine')]})
        empty = self.page_state()
        self.fill_everything()
        entries = self.page.evaluate('history.length')
        self.button().click()
        self.assert_no_template()
        self.assertEqual(self.page_state(), empty)
        self.assertFalse(self.button().is_visible())
        self.assertEqual(self.page.evaluate('document.activeElement.id'), 'typeButton')
        self.assertEqual(self.page.evaluate('history.length'), entries)
        # Nothing written before the click comes back later.
        self.page.wait_for_timeout(300)
        self.assertEqual(self.page_state(), empty)
        self.page.reload()
        self.page.wait_for_timeout(300)
        self.assertEqual(self.page_state(), empty)

    def test_the_templates_of_a_link_are_gone_after_clear(self):
        """Neither a sender's own template nor a link's changed text of a built-in template outlives "Clear"."""
        self.open_fresh(address=self.named_link('Theirs'))
        expect(self.page.locator('#typeButtonText')).to_have_text('Theirs')
        self.button().click()
        self.assertNotIn('Theirs', self.own_menu_names())
        self.open_link(self.page, self.make_link({'template': {'key': 'custom', 'subject': 'Changed', 'body': 'Changed body'}}))
        expect(self.page.locator('#subject')).to_have_value('Changed')
        self.button().click()
        self.choose('custom')
        self.assertEqual(self.editor_text()[0], self.page.evaluate('FLEX_CLAIMER_DATA.templates.custom.subject'))

    def test_the_notice_of_a_link_does_not_come_back_on_a_language_switch(self):
        """The link notice and the error stay gone when the page is translated again."""
        self.open_fresh()
        self.fill_everything()
        self.button().click()
        self.page.locator('#language').select_option('ru')
        self.assertFalse(self.page.locator('#linkNotice').is_visible())
        self.assertEqual(self.page.locator('#error').inner_text(), '')

    def test_clear_keeps_what_the_browser_stores_and_fills_the_saved_name(self):
        """Storage and own templates stay as they were, and the next template gets the saved name."""
        self.open_fresh({'name': 'Ann Driver', 'language': 'ru', 'addresses': {'custom': 'mine@example.com'},
                         'ownTemplates': [self.own_template(1, 'Mine')]})
        self.fill_everything()
        stored = self.storage(self.page)
        self.button().click()
        self.page.wait_for_timeout(300)
        self.assertEqual(self.storage(self.page), stored)
        self.assertEqual(self.own_menu_names(), ['Mine'])
        self.choose('accountPause')
        self.assertEqual(self.page.locator('#name').input_value(), 'Ann Driver')
        self.assertIn('Ann Driver', self.email()[1])

    def test_the_defaults_of_a_template_fill_the_fields_entered_before_clear(self):
        """A field changed before "Clear" takes the template's default when it is chosen again."""
        self.open_fresh()
        self.choose('oldIssues')
        duration = self.page.locator('#customFieldInput-duration')
        duration.fill('two weeks')
        self.button().click()
        self.choose('oldIssues')
        self.assertEqual(duration.input_value(), 'six weeks')


QUESTION = ('confirm', 'Clear the fields and the email? Your details and edits will be lost.')


class ClearQuestionTests(ClearTestCase):
    """When "Clear" asks before it drops something."""
    def test_clear_asks_when_something_entered_or_changed_would_be_lost(self):
        """A dismissed question leaves the page as it was, and an accepted one returns it to the empty start."""
        changed_text = {'subject': 'Changed', 'body': 'Changed body'}

        def edit_template(text):
            """Chooses "Other issue" and replaces the body of its template with the text."""
            self.choose('custom')
            self.open_editor()
            self.page.locator('#templateBody').fill(text)

        def edit_own_template():
            """Chooses the stored own template and changes its template body."""
            self.choose(f'own:{1:016x}')
            self.open_editor()
            self.page.locator('#templateBody').fill('Edited own body')

        def fill_field():
            """Changes a field from the default of its template."""
            self.choose('oldIssues')
            self.page.locator('#customFieldInput-duration').fill('two weeks')

        def open_changed(template):
            """Opens a link with the template and waits for its changed subject."""
            self.open_link(self.page, self.make_link({'template': template}))
            expect(self.page.locator('#subject')).to_have_value('Changed')

        def leave_changed():
            """Opens a changed built-in template from a link, then chooses another issue type."""
            open_changed({'key': 'custom', **changed_text})
            self.choose('accountPause')

        def open_senders():
            """Opens a link that carries the sender's own template."""
            open_changed({'key': 'custom', 'name': 'Theirs', **changed_text})

        def leave_senders():
            """Opens the sender's own template, then chooses an issue type."""
            open_senders()
            self.choose('accountPause')
        reasons = {
            'field': fill_field,
            'manual edit': lambda: self.page.locator('#body').fill('Hello'),
            'edited template': lambda: edit_template('Another body'),
            'invalid template': lambda: edit_template('Broken {{#if}}'),
            'edited own template': edit_own_template,
            "a link's changed template": lambda: open_changed({'key': 'custom', **changed_text}),
            "a link's changed template, another type chosen": leave_changed,
            "a link's changed text of a stored own template": lambda: open_changed({'key': 'custom', 'name': 'Mine', 'id': f'{1:016x}', **changed_text}),
            "the sender's own template": open_senders,
            "the sender's own template, another type chosen": leave_senders,
        }
        for case, enter in reasons.items():
            with self.subTest(case):
                self.open_fresh({'name': 'Ann Driver', 'ownTemplates': [self.own_template(1, 'Mine')]})
                enter()
                self.page.wait_for_function('location.hash.length > 1')
                self.page.wait_for_timeout(300)
                before = self.page_state()
                asked = self.answer_dialogs(None, '')
                self.button().click()
                self.assertEqual(asked, [QUESTION])
                self.page.wait_for_timeout(100)
                self.assertEqual(self.page_state(), before)
                self.button().click()
                self.assertEqual(asked, [QUESTION, QUESTION])
                self.assert_no_template()

    def test_clear_does_not_ask_when_nothing_entered_is_lost(self):
        """A chosen template, changed recipients or an unchanged template of a link are cleared at once."""
        def change_recipients():
            """Adds Jeff and replaces the custom address."""
            self.page.locator('#sendJeff').check()
            self.page.locator('#emailCustom').fill('other@example.com')

        def open_unchanged():
            """Opens a link whose subject and body equal those of the built-in template."""
            template = self.page.evaluate('FLEX_CLAIMER_DATA.templates.accountPause')
            self.open_link(self.page, self.make_link({'template': {'key': 'accountPause', 'subject': template['subject'], 'body': template['body']}}))
            expect(self.page.locator('#type')).to_have_value('accountPause')
        cases = {
            'template, with the name the browser filled': lambda: self.choose('accountPause'),
            'template with a default': lambda: self.choose('oldIssues'),
            'own template': lambda: self.choose(f'own:{1:016x}'),
            'recipients': change_recipients,
            "a link's unchanged template": open_unchanged,
        }
        for case, enter in cases.items():
            with self.subTest(case):
                self.open_fresh({'name': 'Ann Driver', 'ownTemplates': [self.own_template(1, 'Mine')]})
                enter()
                asked = self.answer_dialogs()
                self.button().click()
                self.assertEqual(asked, [])
                self.assert_no_template()
                self.assertFalse(self.button().is_visible())

    def test_clear_does_not_ask_after_a_typed_name_as_it_stays(self):
        """The browser keeps a typed name, so Clear drops nothing: the name fills the field of the next template."""
        self.open_fresh({'name': 'Ann Driver'})
        self.choose('accountPause')
        self.page.locator('#name').fill('Bob Driver')
        asked = self.answer_dialogs()
        self.button().click()
        self.assertEqual(asked, [])
        self.assert_no_template()
        self.choose('accountPause')
        self.assertEqual(self.page.locator('#name').input_value(), 'Bob Driver')

    def test_the_button_and_the_question_are_in_russian_and_fit_a_narrow_screen(self):
        """At 360 px the button does not move the form or overflow, and sits at the right edge of its card head."""
        self.open_fresh({'language': 'ru'})
        self.page.set_viewport_size({'width': 360, 'height': 740})
        form_top = self.page.evaluate("document.getElementById('blockForm').offsetTop")
        self.page.locator('#body').fill('Hello')
        self.assertEqual(self.page.evaluate("document.getElementById('blockForm').offsetTop"), form_top)
        self.assertEqual(self.button().inner_text(), 'Очистить')
        overflow = self.page.evaluate('''() => {
          const head = document.getElementById('clearDraft').closest('.card-head'), root = document.documentElement;
          return [head.scrollWidth - head.clientWidth, root.scrollWidth - root.clientWidth];
        }''')
        self.assertEqual(overflow, [0, 0])
        head = self.page.locator('.card-head').first.bounding_box()
        box = self.button().bounding_box()
        self.assertEqual(round(head['x'] + head['width'] - box['x'] - box['width']), 20)
        asked = self.answer_dialogs(None)
        self.button().click()
        self.assertEqual(asked, [('confirm', 'Очистить поля и письмо? Введённые данные и правки будут потеряны.')])


if __name__ == '__main__':
    unittest.main()
