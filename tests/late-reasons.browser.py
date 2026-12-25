"""Browser checks of the built-in template "Late delivery — with reasons": its checkboxes, the fields they show, what
sending asks for, and how the ticks live through manual edits, share links and "Clear"; build dist/index.html before
running this file."""
import unittest
from urllib.parse import unquote

from playwright.sync_api import expect

from helpers.browser import URL, BrowserTestCase

# The labels of the checkboxes by key, in template order, in English and in Russian.
LABELS = {
    'en': {'minor': 'Minor delay', 'traffic': 'Traffic congestion', 'night': 'Nighttime block'},
    'ru': {'minor': 'Небольшое опоздание', 'traffic': 'Пробки', 'night': 'Ночной блок'},
}
# How the paragraph of each reason starts, by key, in template order; the minutes are the template's default.
PARAGRAPHS = {
    'minor': 'The deliveries recorded as late had only a minor delay of no more than 5 min.',
    'traffic': 'There was heavy traffic congestion on the road during my block.',
    'night': 'The block took place during nighttime hours,',
}


class LateReasonsTestCase(BrowserTestCase):
    """BrowserTestCase with the built-in late-delivery template chosen and the block date filled. It holds no tests."""

    def setUp(self):
        """Changes from the base setup's template to the late-delivery one; the date filled there stays."""
        super().setUp()
        self.choose('lateReasons')

    def box(self, key):
        """The checkbox of the reason."""
        return self.page.locator(f'#customFieldInput-{key}')


class LateReasonsFormTests(LateReasonsTestCase):
    def test_the_reasons_are_unticked_checkboxes_in_template_order_labelled_in_the_interface_language(self):
        """Checked in both interface languages, by the visible rows and by the accessible names."""
        for language, labels in LABELS.items():
            with self.subTest(language):
                self.page.locator('#language').select_option(language)
                rows = self.page.locator('#customFields .template-tick:visible')
                self.assertEqual(rows.all_inner_texts(), list(labels.values()))
                for label in labels.values():
                    box = self.page.get_by_role('checkbox', name=label, exact=True)
                    expect(box).to_be_visible()
                    expect(box).not_to_be_checked()

    def test_each_ticked_reason_adds_its_paragraph_and_unticking_leaves_no_trace(self):
        """Ticked out of order, the paragraphs keep template order; unticked, the body is as it was at the start."""
        body = self.page.locator('#body')
        untouched = body.input_value()
        for key in ('night', 'minor', 'traffic'):
            self.assertNotIn(PARAGRAPHS[key], body.input_value())
            self.box(key).check()
        text = body.input_value()
        positions = [text.find(paragraph) for paragraph in PARAGRAPHS.values()]
        self.assertNotIn(-1, positions)
        self.assertEqual(positions, sorted(positions))
        for key in ('minor', 'night', 'traffic'):
            self.box(key).uncheck()
            self.assertNotIn(PARAGRAPHS[key], body.input_value())
        self.assertEqual(body.input_value(), untouched)

    def test_the_minutes_show_after_minor_delay_only_while_it_is_ticked_and_keep_a_typed_value(self):
        """A hidden minutes field is also disabled and not required, and keeps what was typed for the next tick."""
        minutes = self.page.locator('#customFieldInput-minutes')

        def minutes_are_hidden():
            """Checks that the minutes field is out of sight and cannot take part in sending."""
            expect(minutes).to_be_hidden()
            expect(minutes).to_be_disabled()
            self.assertFalse(minutes.evaluate('el => el.required'))

        minutes_are_hidden()
        self.box('minor').check()
        labels = self.page.locator('#customFields label:visible').all_inner_texts()
        self.assertEqual(labels, ['Minor delay', 'minutes · required', 'Traffic congestion', 'Nighttime block'])
        expect(minutes).to_be_enabled()
        expect(minutes).to_have_value('5')
        self.assertTrue(minutes.evaluate('el => el.required'))
        minutes.fill('12')
        self.box('minor').uncheck()
        minutes_are_hidden()
        self.box('minor').check()
        expect(minutes).to_have_value('12')
        self.assertIn('no more than 12 min.', self.page.locator('#body').input_value())


class LateReasonsSendingTests(LateReasonsTestCase):
    """The page has a Share button and keeps what Create email, Copy text and Share send."""

    def setUp(self):
        """Replaces Share with a recorder and reloads so that the button shows, then fills the date and stubs the clipboard."""
        super().setUp()
        self.page.add_init_script('window.testShares = []; navigator.share = async data => { window.testShares.push(data.text); };')
        self.open_link(self.page, URL)
        self.choose('lateReasons')
        self.page.locator('#date').fill('2026-10-01')
        self.stub_clipboard()

    def send_each_way(self):
        """Selects Create email, Copy text and Share in turn and returns after each what it sent (None for nothing)
        and the message under the form."""
        actions = {
            'testMailto': lambda: self.page.locator('#createEmail').click(),
            'testCopied': lambda: self.copy_action('copy'),
            'testShares': lambda: self.page.locator('#share').click(),
        }
        results = []
        for kept, act in actions.items():
            self.page.evaluate("window.testMailto = window.testCopied = null; window.testShares = []")
            act()
            self.page.wait_for_function('kept => [window[kept]].flat()[0] != null || document.getElementById("error").textContent !== ""', arg=kept)
            sent = self.page.evaluate(f'[window.{kept}].flat()[0] ?? null')
            results.append((sent, self.page.locator('#error').inner_text()))
        return results

    def assert_refused(self, message):
        """Each way of sending sends nothing and shows the message."""
        self.assertEqual(self.send_each_way(), [(None, message)] * 3)

    def assert_sent(self, included):
        """Each way of sending sends the email with the included text and shows no message."""
        for sent, message in self.send_each_way():
            self.assertIsNotNone(sent)
            self.assertIn(included, unquote(sent))
            self.assertEqual(message, '')

    def test_sending_waits_until_a_reason_is_ticked_or_the_details_are_filled_in(self):
        """A details field of only spaces counts as empty; the message also sits on the first checkbox."""
        for language, message in [('ru', 'Отметь причину или опиши, что произошло.'), ('en', 'Tick a reason or fill in the details.')]:
            with self.subTest(language):
                self.page.locator('#language').select_option(language)
                self.assert_refused(message)
                self.assertEqual(self.box('minor').evaluate('el => el.validationMessage'), message)
        self.box('traffic').check()
        self.assert_sent('There was heavy traffic congestion')
        self.box('traffic').uncheck()
        self.page.locator('#details').fill('   ')
        self.assert_refused('Tick a reason or fill in the details.')
        self.page.locator('#details').fill('The gate was closed.')
        self.assert_sent('The gate was closed.')

    def test_the_form_submits_natively_again_once_another_field_fills_the_group(self):
        """A group message left on a field would keep the browser from submitting."""
        # requestSubmit is the browser's own submit, which a message left on a field would block.
        submit = "window.testMailto = null; document.getElementById('blockForm').requestSubmit()"
        self.page.locator('#createEmail').click()
        self.page.evaluate(submit)
        self.assertIsNone(self.page.evaluate('window.testMailto'))
        self.page.locator('#details').fill('The gate was closed.')
        self.page.evaluate(submit)
        self.assertIsNotNone(self.page.evaluate('window.testMailto'))


class LateReasonsStateTests(LateReasonsTestCase):
    """How the ticks live through a share link, manual edits, "Clear" and the layout."""

    def test_a_share_link_opens_in_a_fresh_page_with_the_same_ticks_minutes_and_email(self):
        """The ticks of the opened link are live: unticking there removes the paragraph."""
        self.box('minor').check()
        self.box('night').check()
        self.page.locator('#customFieldInput-minutes').fill('12')
        body = self.page.locator('#body').input_value()
        self.stub_clipboard()
        link = self.copied_by('copyShareLink')
        page = self.new_page()
        page.goto(link)
        expect(page.locator('#body')).to_have_value(body)
        for key, ticked in {'minor': True, 'traffic': False, 'night': True}.items():
            box = page.get_by_role('checkbox', name=LABELS['en'][key], exact=True)
            expect(box).to_be_checked(checked=ticked)
        expect(page.locator('#customFieldInput-minutes')).to_have_value('12')
        page.locator('#customFieldInput-minor').uncheck()
        self.assertNotIn('minor delay', page.locator('#body').input_value())

    def test_a_sender_named_true_shares_a_link_with_the_same_ticks(self):
        """The name is the same text as a tick's value, which must not turn the tick into {{name}}."""
        # Only a template that uses {{name}} shows the name input.
        self.choose('custom')
        self.page.locator('#templateBody').fill('{{name}}')
        self.page.locator('#name').fill('true')
        self.choose('lateReasons')
        self.box('night').check()
        self.stub_clipboard()
        link = self.copied_by('copyShareLink')
        page = self.new_page()
        page.goto(link)
        expect(page.locator('#customFieldInput-night')).to_be_checked()

    def test_a_sender_named_true_passes_on_a_linked_tick_that_no_template_has_shown(self):
        """The tick is passed on unshown, while the same text in the details is shared as the name."""
        sender = self.new_page({'name': 'true'})
        # The details are a text field, so the name in them still travels as {{name}}.
        self.open_link(sender, self.make_link({'fields': {'night': 'true', 'details': 'true'}}))
        self.stub_clipboard(sender)
        self.copy_action('copyShareLink', sender)
        sender.wait_for_function('window.testCopied !== undefined')
        self.open_link(self.page, sender.evaluate('window.testCopied'))
        self.choose('lateReasons')
        expect(self.box('night')).to_be_checked()
        expect(self.page.locator('#details')).to_have_value('{{name}}')

    def test_ticking_and_unticking_after_a_manual_edit_keeps_the_edit(self):
        """The driver's own line stays while the paragraphs around it come and go."""
        body = self.page.locator('#body')
        self.box('traffic').check()
        # Typed at the end of the body: fill() would replace the whole body, which unbinds every paragraph.
        body.press('Control+End')
        body.press_sequentially('\nMy own words.')
        self.box('night').check()
        self.box('traffic').uncheck()
        text = body.input_value()
        self.assertIn('My own words.', text)
        self.assertIn(PARAGRAPHS['night'], text)
        self.assertNotIn(PARAGRAPHS['traffic'], text)
        self.box('night').uncheck()
        self.assertIn('My own words.', body.input_value())
        self.assertNotIn(PARAGRAPHS['night'], body.input_value())

    def test_clear_asks_after_a_tick_alone_and_unticks(self):
        """A tick counts as something to lose, so the confirmation appears and the reasons come back unticked."""
        self.open_link(self.page, URL)
        self.choose('lateReasons')
        asked = self.answer_dialogs('')
        self.box('traffic').check()
        self.page.locator('#clearDraft').click()
        self.assertEqual(asked, [('confirm', 'Clear the fields and the email? Your details and edits will be lost.')])
        self.choose('lateReasons')
        for key in LABELS['en']:
            expect(self.box(key)).not_to_be_checked()
        self.assertNotIn(PARAGRAPHS['traffic'], self.page.locator('#body').input_value())

    def test_a_toggled_checkbox_keeps_the_focus(self):
        """Toggled from the keyboard, both ways: the redrawn fields must not move the focus away."""
        box = self.box('minor')
        box.focus()
        for ticked in (True, False):
            box.press('Space')
            expect(box).to_be_checked(checked=ticked)
            expect(box).to_be_focused()

    def test_the_checkboxes_fit_a_narrow_screen_in_russian(self):
        """At 360 pixels, with the minutes shown, the page does not scroll sideways."""
        self.page.set_viewport_size({'width': 360, 'height': 740})
        self.page.locator('#language').select_option('ru')
        self.box('minor').check()
        self.assertEqual(self.page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth'), 0)


if __name__ == '__main__':
    unittest.main()
