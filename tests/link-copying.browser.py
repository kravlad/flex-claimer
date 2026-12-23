"""Browser checks of the copy menu items that copy a link: what they do while there is no draft, and what "Clear" does
to a copy in progress; build dist/index.html before running this file."""
import unittest

from playwright.sync_api import expect

from helpers.browser import URL
from helpers.empty_start import EmptyStartTestCase
from helpers.shorteners import FakeShorteners

# The copy menu items of the long links and of the short links made from them.
LINK_ITEMS = ('copyShareLink', 'copyAgentLink', 'copyTextLink',
              'copyShortShareLink', 'copyShortAgentLink', 'copyShortTextLink')
NOTHING_TO_SHARE = 'Nothing to share yet: choose an issue type or write an email.'


class LinkCopyingTestCase(EmptyStartTestCase):
    """The actions and checks the tests of the link items share; it holds no tests."""

    def fake_shortener(self, short_link='https://spoo.me/Ab1', hold=()):
        """Answers spoo.me with the short link on the test's page; with hold=['spoo.me'] only on release()."""
        return FakeShorteners(self.page, {'spoo.me': (200, {'short_url': short_link})}, hold=hold)

    def assert_nothing_shared(self, fake, address):
        """Asserts that the page says there is nothing to share, and that nothing was copied, no shortener was asked
        and the address is still the given one."""
        expect(self.page.locator('#actionStatus')).to_have_text(NOTHING_TO_SHARE)
        self.assertIsNone(self.page.evaluate('window.testCopied'))
        self.assertEqual(fake.requests, [])
        self.assertEqual(self.outside_requests, [])
        self.assertEqual(self.page.url, address)


class NothingToShareTests(LinkCopyingTestCase):
    """The link items while the page holds no draft."""

    def test_on_the_empty_start_each_link_item_copies_nothing_asks_no_shortener_and_says_why(self):
        """On the empty start no item copies the bare address, with both ways of writing the clipboard."""
        for stub in (self.stub_clipboard, self.stub_clipboard_items):
            for action in LINK_ITEMS:
                with self.subTest(clipboard=stub.__name__, action=action):
                    self.open_fresh()
                    stub()
                    fake = self.fake_shortener()
                    self.copy_action(action)
                    self.assert_nothing_shared(fake, URL)

    def test_an_unreadable_link_stays_in_the_address_after_a_link_item_until_the_first_edit(self):
        """A link item on the page of an unreadable link does not write the address."""
        link = URL + '#v1.damaged'
        for action in LINK_ITEMS:
            with self.subTest(action=action):
                self.open_fresh(address=link)
                expect(self.page.locator('#linkNotice')).to_be_visible()
                self.stub_clipboard()
                fake = self.fake_shortener()
                self.copy_action(action)
                self.assert_nothing_shared(fake, link)
        self.page.locator('#body').fill('Hello')
        self.address_state('state => state.edits?.body === "Hello"')

    def test_the_status_of_a_link_item_without_a_draft_is_in_russian_and_follows_a_language_switch(self):
        """The status of both kinds of item is translated, also by a switch of the language afterwards."""
        russian = 'Делиться пока нечем: выбери тип обращения или напиши письмо.'
        for action in ('copyShareLink', 'copyShortShareLink'):
            with self.subTest(action=action):
                self.open_fresh({'language': 'ru'})
                self.stub_clipboard()
                self.copy_action(action)
                expect(self.page.locator('#actionStatus')).to_have_text(russian)
                self.page.locator('#language').select_option('en')
                expect(self.page.locator('#actionStatus')).to_have_text(NOTHING_TO_SHARE)
                self.page.locator('#language').select_option('ru')
                expect(self.page.locator('#actionStatus')).to_have_text(russian)


class SecondCopyTests(LinkCopyingTestCase):
    """A second link item selected while the first one has not finished, without "Clear"."""

    def test_a_second_copy_does_not_drop_the_first_one(self):
        """A short copy that waits for its shortener still copies and reports after a long copy made meanwhile."""
        self.open_fresh()
        self.page.locator('#body').fill('Draft')
        self.stub_clipboard()
        fake = self.fake_shortener(hold=['spoo.me'])
        self.copy_action('copyShortShareLink')
        fake.wait_until_held()
        self.assertEqual(self.copied_by('copyShareLink'), self.page.url)
        fake.release()
        expect(self.page.locator('#actionStatus')).to_contain_text('Short share link copied.')
        self.assertEqual(self.page.evaluate('window.testCopied'), 'https://spoo.me/Ab1')


class ClearDuringCopyTests(LinkCopyingTestCase):
    """Selecting "Clear" while a link item has not finished its copy."""

    def fail_clipboard(self):
        """Makes both ways of writing text fail, so a copy would offer its link in a dialog."""
        self.page.evaluate('''Object.defineProperty(navigator, 'clipboard', {configurable: true, value: undefined});
        document.execCommand = () => false;''')

    def clear(self):
        """Selects "Clear", accepting its question, and returns the list that records each dialog opened afterwards."""
        self.page.locator('#clearDraft').click()
        expect(self.page.locator('#body')).to_have_value('')
        dialogs = []
        self.page.on('dialog', lambda dialog: dialogs.append(dialog.type))
        return dialogs

    def assert_dropped(self, dialogs):
        """Asserts, after time for a copy to finish, that the page shows no status, opened no dialog and copied
        nothing."""
        self.page.wait_for_timeout(500)
        self.assertEqual(self.page.locator('#actionStatus').inner_text(), '')
        self.assertEqual(dialogs, [])
        self.assertIsNone(self.page.evaluate('window.testCopied'))

    def test_after_clear_a_short_copy_that_waits_for_the_shortener_is_dropped(self):
        """The answer that comes after "Clear" copies nothing and shows nothing, whether it holds a short link or not;
        the clipboard write started in the click rejects, and no other write follows."""
        for stub in (self.stub_clipboard_items, self.stub_clipboard, self.fail_clipboard):
            for status in (200, 503):
                with self.subTest(clipboard=stub.__name__, status=status):
                    self.open_fresh()
                    self.page.locator('#body').fill('Old draft')
                    stub()
                    fake = FakeShorteners(self.page, {'spoo.me': (status, {'short_url': 'https://spoo.me/old'})},
                                          hold=['spoo.me'])
                    self.copy_action('copyShortShareLink')
                    fake.wait_until_held()
                    dialogs = self.clear()
                    fake.release()
                    self.assert_dropped(dialogs)
                    if stub == self.stub_clipboard_items:
                        calls = self.page.evaluate('window.testClipboardCalls')
                        self.assertEqual([call['method'] for call in calls], ['write'])

    def hold_link_encoding(self):
        """Holds the encoding of every draft from now on, until window.testReleaseLinks() lets them all finish."""
        self.page.evaluate('''() => {
          const encode = FlexShareLink.encode, held = [];
          FlexShareLink.encode = state => new Promise(resolve => held.push(() => resolve(encode(state))));
          window.testReleaseLinks = () => held.splice(0).forEach(release => release());
        }''')

    def test_after_clear_a_copy_whose_link_is_still_being_made_is_dropped_and_asks_no_shortener(self):
        """A long and a short item selected just before "Clear" copy nothing, not even the bare address."""
        for action in ('copyShareLink', 'copyShortShareLink'):
            with self.subTest(action=action):
                self.open_fresh()
                self.page.locator('#body').fill('Old draft')
                self.address_state()
                self.stub_clipboard_items()
                fake = self.fake_shortener()
                self.hold_link_encoding()
                self.copy_action(action)
                dialogs = self.clear()
                self.page.evaluate('window.testReleaseLinks()')
                self.assert_dropped(dialogs)
                self.assertEqual(fake.requests, [])

    def hold_clipboard_writes(self):
        """Keeps a text write of the clipboard pending until window.testFinishWrite(works) resolves or rejects it; the
        fallback without the Clipboard API fails."""
        self.page.evaluate('''() => {
          Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {
            writeText: () => new Promise((resolve, reject) => {
              window.testFinishWrite = works => works ? resolve() : reject(new Error('Denied'));
            }),
          }});
          document.execCommand = () => false;
        }''')

    def test_after_clear_a_copy_that_waits_for_the_clipboard_shows_no_status_and_no_dialog(self):
        """A long and a short item whose clipboard write finishes after "Clear" report nothing, whether it works or
        not."""
        for action in ('copyShareLink', 'copyShortShareLink'):
            for works in (True, False):
                with self.subTest(action=action, works=works):
                    self.open_fresh()
                    self.page.locator('#body').fill('Old draft')
                    self.hold_clipboard_writes()
                    self.fake_shortener()
                    self.copy_action(action)
                    self.page.wait_for_function('window.testFinishWrite !== undefined')
                    dialogs = self.clear()
                    self.page.evaluate('works => window.testFinishWrite(works)', works)
                    self.assert_dropped(dialogs)

    def test_a_copy_started_after_clear_works_while_the_dropped_one_still_waits(self):
        """The new draft's long and short links are copied, and the late answer of the dropped copy changes neither the
        clipboard nor the status."""
        for stub in (self.stub_clipboard_items, self.stub_clipboard):
            with self.subTest(clipboard=stub.__name__):
                self.open_fresh()
                self.page.locator('#body').fill('Old draft')
                stub()
                fake = self.fake_shortener('https://spoo.me/old', hold=['spoo.me'])
                self.copy_action('copyShortShareLink')
                fake.wait_until_held()
                self.clear()
                self.page.locator('#body').fill('New draft')
                self.address_state('state => state.edits?.body === "New draft"')
                self.assertEqual(self.copied_by('copyShareLink'), self.page.url)
                fake.hold.clear()
                fake.answers['spoo.me'] = (200, {'short_url': 'https://spoo.me/new'})
                self.assertEqual(self.copied_by('copyShortShareLink'), 'https://spoo.me/new')
                status = self.page.locator('#actionStatus').inner_text()
                self.assertTrue(status.startswith('Short share link copied.'), status)
                fake.answers['spoo.me'] = (200, {'short_url': 'https://spoo.me/old'})
                fake.release()
                self.page.wait_for_timeout(500)
                self.assertEqual(self.page.evaluate('window.testCopied'), 'https://spoo.me/new')
                self.assertEqual(self.page.locator('#actionStatus').inner_text(), status)


if __name__ == '__main__':
    unittest.main(verbosity=2)
