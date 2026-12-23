"""Shared harness of the browser tests: the served page and its constants, and BrowserTestCase with the page
setup and the actions that test files share; build dist/index.html before running them."""
import json
import shutil
import unittest
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
URL = 'http://flex-claimer.test/'
STORAGE_KEY = 'flex-claimer.preferences.v1'
# The link shorteners the page may ask; no test may reach the real ones (see watch_network).
SHORTENER_HOSTS = ('spoo.me', 'is.gd', 'v.gd')
# The site the Google Translate links open; no test may reach the real one either.
TRANSLATE_HOST = 'translate.google.com'


def accept_dialog(dialog):
    """The default dialog handler of every test page: accepts the dialog with its default value."""
    dialog.accept()


class BrowserTestCase(unittest.TestCase):
    """Base of the browser test cases: one Chromium per class, and per test a fresh context with the built page
    open on the custom type with its editor. It records page errors, which fail the test, and requests outside the
    page, and provides the actions on the editor, menus, dialogs, own templates and share links. It holds no tests."""

    @classmethod
    def setUpClass(cls):
        cls.playwright = sync_playwright().start()
        options = {'headless': True, 'args': ['--no-sandbox']}
        chromium = shutil.which('chromium') or shutil.which('chromium-browser')
        if chromium:
            options['executable_path'] = chromium
        cls.browser = cls.playwright.chromium.launch(**options)
        cls.html = (ROOT / 'dist/index.html').read_text()

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()

    def setUp(self):
        self.context = self.browser.new_context(viewport={'width': 1200, 'height': 900})
        self.page = self.context.new_page()
        self.errors = []
        self.outside_requests = []
        self.watch_network(self.page)
        self.page.on('pageerror', lambda error: self.errors.append(str(error)))
        self.page.on('dialog', accept_dialog)
        self.serve(self.page)
        self.page.add_init_script('''const nativeClick = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function() {
          if (this.href.startsWith('mailto:')) window.testMailto = this.href;
          else nativeClick.call(this);
        };''')
        self.page.goto(URL)
        self.choose('custom')
        self.open_editor()
        self.page.locator('#date').fill('2026-10-01')

    def tearDown(self):
        self.context.close()
        self.assertEqual(self.errors, [])

    def watch_network(self, page):
        """Records each request the page makes outside the served page, and aborts every request to a link shortener
        or to Google Translate that a test has not answered itself, so a test that forgets its own route fails instead
        of calling the service.
        The abort is a route of the page's context; a route of the page, such as FakeShorteners installs, is used first."""
        for host in (*SHORTENER_HOSTS, TRANSLATE_HOST):
            page.context.route(f'https://{host}/**', lambda route: route.abort())
        page.on('request', lambda request: request.url.startswith('http') and not request.url.startswith(URL)
                and self.outside_requests.append((request.method, request.url)))

    def serve(self, page):
        """Serves the built page at URL, also with a query, so share links of any form open."""
        page.route(URL + '**', lambda route: route.fulfill(body=self.html, content_type='text/html'))

    def choose(self, key):
        self.page.locator('#typeButton').click()
        leaf = self.page.locator(f'[data-key="{key}"]')
        if not leaf.is_visible():
            group = leaf.locator('xpath=../..').locator('xpath=preceding-sibling::button')
            group.focus()
            group.press('ArrowRight')
        leaf.focus()
        leaf.press('Enter')
        self.assertEqual(self.page.locator('#type').input_value(), key)

    def open_editor(self, page=None):
        """Opens the template editor of the page (the test's own by default); selecting a type never opens it."""
        (page or self.page).locator('#templateEditor').evaluate('el => { el.open = true; }')

    def answer_dialogs(self, *answers, page=None):
        """Answers the next dialogs of the page (the test's own by default) in order with the given texts instead of
        accepting them with their default; None dismisses one, and dialogs past the answers are dismissed. Returns the
        list that records each dialog as (type, message)."""
        page = page or self.page
        seen, pending = [], list(answers)

        def answer(dialog):
            seen.append((dialog.type, dialog.message))
            text = pending.pop(0) if pending else None
            if text is None:
                dialog.dismiss()
            else:
                dialog.accept(text)
        page.remove_listener('dialog', accept_dialog)
        page.on('dialog', answer)
        return seen

    def stored_own_templates(self, page=None):
        """The own templates stored in the page's preferences."""
        return json.loads(self.storage(page or self.page)[STORAGE_KEY])['ownTemplates']

    def open_my_templates_menu(self):
        """Opens the type menu and in it the "My templates" submenu, with the keyboard."""
        self.page.locator('#typeButton').click()
        group = self.page.locator('#typeMenuList > li > .menu-group').last
        group.focus()
        group.press('ArrowRight')

    def open_new_template(self, how='Enter'):
        """Opens the "New template…" dialog from the type menu, activating the item by the given key or by a click."""
        self.open_my_templates_menu()
        item = self.page.locator('[data-key="own:new"]')
        if how == 'click':
            item.click()
        else:
            item.press(how)

    def based_on_builtin(self, number, name, key, subject=None, body=None):
        """A stored own template with an id made from number, based on the built-in template key; its recorded base
        text is the shipped text unless subject or body is given, and its own text is the recorded base text."""
        builtin = self.page.evaluate('key => FLEX_CLAIMER_DATA.templates[key]', key)
        base = {'key': key, 'subject': builtin['subject'] if subject is None else subject, 'body': builtin['body'] if body is None else body}
        return {**self.own_template(number, name, base['subject'], base['body']), 'base': base}

    def based_on_own(self, number, name, source):
        """A stored own template with an id made from number, based on the stored own template source with its text."""
        return {**self.own_template(number, name, source['subject'], source['body']),
                'base': {'id': source['id'], 'subject': source['subject'], 'body': source['body']}}

    def base_line(self):
        """The "Made from" line of the editor as shown, or None while it is hidden."""
        line = self.page.locator('#baseLine')
        return line.inner_text().strip() if line.is_visible() else None

    def base_note(self):
        """The text of the note that the base template has changed, or None while it is hidden."""
        note = self.page.locator('#baseNotice')
        return note.inner_text().split('\n')[0].strip() if note.is_visible() else None

    def seed_own_templates(self, *templates):
        """Stores the given own templates in the test's own page and reloads it with the template editor open; the issue
        type is the one the share link in the address holds."""
        self.page.evaluate('([key, value]) => localStorage.setItem(key, value)', [STORAGE_KEY, json.dumps({'ownTemplates': list(templates)})])
        self.page.reload()
        self.open_editor()

    def own_template(self, number, name, subject='Own subject', body='Own body'):
        """A stored own template with an id made from number."""
        return {'id': f'{number:016x}', 'name': name, 'subject': subject, 'body': body}

    def own_menu_names(self):
        """The labels of the "My templates" group, in menu order."""
        own_group = self.page.locator('#typeMenuList > li > .menu-group').last.locator('xpath=following-sibling::ul')
        return [label.strip() for label in own_group.locator('.menu-item').all_text_contents()]

    def editor_text(self):
        """The subject and body of the template editor."""
        return self.page.locator('#templateSubject').input_value(), self.page.locator('#templateBody').input_value()

    def named_link(self, name='Gate code', subject='Gate {{station}}', body='Shared body {{date}}', id=None):
        """A share link that carries an own template of the sender under name, and its id when one is given."""
        return self.make_link({'template': {'key': 'custom', 'name': name, **({} if id is None else {'id': id}),
                                            'subject': subject, 'body': body}})

    def new_page(self, preferences=None):
        """Opens the page in a fresh browser context, optionally with saved preferences; errors fail the test."""
        context = self.browser.new_context(viewport={'width': 1200, 'height': 900})
        self.addCleanup(context.close)
        page = context.new_page()
        page.on('pageerror', lambda error: self.errors.append(str(error)))
        page.on('dialog', accept_dialog)
        self.watch_network(page)
        self.serve(page)
        if preferences is not None:
            page.goto(URL)
            page.evaluate('([key, value]) => localStorage.setItem(key, value)', [STORAGE_KEY, json.dumps(preferences)])
        return page

    def open_link(self, page, link):
        """Loads a link as a new document; a link that differs only in its fragment would not reload the page."""
        page.goto('about:blank')
        page.goto(link)

    def storage(self, page):
        """Returns every localStorage entry of the page as a dict."""
        return page.evaluate('Object.fromEntries(Object.entries(localStorage))')

    def make_link(self, state):
        """Encodes a share link state with the page's own module."""
        return URL + '#' + self.page.evaluate('state => FlexShareLink.encode(state)', state)

    def stub_clipboard(self, page=None):
        """Replaces the clipboard of the page with one that keeps the last copied text in window.testCopied."""
        (page or self.page).evaluate('''Object.defineProperty(navigator, 'clipboard', {
          configurable: true, value: {writeText: async text => {window.testCopied = text;}}
        });''')

    def stub_clipboard_items(self, refuses_write=False, page=None):
        """Replaces the clipboard and ClipboardItem of the page (both exist only on secure pages) with ones that behave as
        the browser's do for text/plain: write() takes ClipboardItems whose value may be a promise, waits for it, accepts
        only a Blob of type text/plain, rejects when the promise rejects (or at once when refuses_write is set, as a browser
        that wants a user gesture does) and otherwise keeps the text in window.testCopied. window.testClipboardCalls
        records each call as {method, active}: active is whether the click's user activation was still on."""
        (page or self.page).evaluate("""refusesWrite => {
          window.testClipboardCalls = [];
          const record = method => window.testClipboardCalls.push({method, active: navigator.userActivation.isActive});
          window.ClipboardItem = class { constructor(items) { this.items = items; } };
          Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {
            writeText: async text => { record('writeText'); window.testCopied = text; },
            write: async items => {
              record('write');
              if (refusesWrite) throw new DOMException('Denied', 'NotAllowedError');
              const blob = await items[0].items['text/plain'];
              if (!(blob instanceof Blob) || blob.type !== 'text/plain') throw new TypeError('Not a text/plain Blob');
              window.testCopied = await blob.text();
            },
          }});
        }""", refuses_write)

    # Copy menu items that sit under More instead of on the top level of the menu.
    COPY_MORE_ITEMS = ('copyOneLine', 'copyJson', 'copyAgentLink', 'copyShortAgentLink', 'copyTextLink', 'copyShortTextLink')

    def copy_action(self, action, page=None):
        """Open the Copy menu, expand More when the given action button (an element id) sits under it, and select it.

        Works on the test's own page unless another page is given."""
        page = page or self.page
        toggle = page.locator('#copyMenu > summary')
        self.assertEqual(toggle.count(), 1)
        toggle.click()
        if action in self.COPY_MORE_ITEMS:
            page.locator('#copyMore').click()
        page.locator(f'#{action}').click()

    def copied_by(self, action):
        """Selects a copy menu item that copies a link and returns the text it put on the clipboard."""
        self.page.evaluate('window.testCopied = undefined')
        self.copy_action(action)
        self.page.wait_for_function('window.testCopied !== undefined')
        return self.page.evaluate('window.testCopied')
