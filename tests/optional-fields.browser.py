"""Browser regression checks; build dist/index.html before running this file."""
import json
import re
import shutil
import time
import unittest
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
URL = 'http://flex-claimer.test/'
STORAGE_KEY = 'flex-claimer.preferences.v1'
FIELDS = ['date', 'start', 'end', 'station', 'name', 'details']
# The link shorteners the page may ask; no test may reach the real ones (see watch_network).
SHORTENER_HOSTS = ('spoo.me', 'is.gd', 'v.gd')
CORS_HEADERS = {'Access-Control-Allow-Origin': '*'}


class FakeShorteners:
    """Answers the endpoints of the given shorteners on one page as the real services do, and records each request.

    answers maps a host to (HTTP status, JSON body). Every answer allows any origin (Access-Control-Allow-Origin: *), as
    the real services do. The CORS preflight of spoo.me's JSON POST (an OPTIONS request for its Content-Type header)
    never reaches a route handler: Playwright answers the preflight of an intercepted cross-origin request itself (and
    adds the CORS headers to a fulfilled answer that lacks them), so the handler only sees the POST; the explicit
    header keeps the fake the same as the real service without depending on that. A host in hold is not answered
    until release() is called, so a test can look at the page while the request is pending. requests holds each
    answered request: host, method, url and post body."""

    def __init__(self, page, answers, hold=()):
        self.page, self.answers, self.hold = page, answers, set(hold)
        self.requests, self.held = [], []
        for host in answers:
            page.route(f'https://{host}/**', self.handle)

    def handle(self, route):
        request = route.request
        host = urlsplit(request.url).hostname
        self.requests.append({'host': host, 'method': request.method, 'url': request.url, 'body': request.post_data})
        if host in self.hold:
            self.held.append((route, host))
        else:
            self.answer(route, host)

    def answer(self, route, host):
        status, body = self.answers[host]
        route.fulfill(status=status, headers=CORS_HEADERS, content_type='application/json', body=json.dumps(body))

    def wait_until_held(self):
        """Waits until a request is held, for about two seconds."""
        for _ in range(100):
            if self.held:
                return
            self.page.wait_for_timeout(20)
        raise AssertionError('no request was held')

    def release(self):
        """Answers every held request."""
        held, self.held = self.held, []
        for route, host in held:
            self.answer(route, host)


def accept_dialog(dialog):
    """The default dialog handler of every test page: accepts the dialog with its default value."""
    dialog.accept()


class OptionalFieldsTests(unittest.TestCase):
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
        self.page.add_init_script('''HTMLAnchorElement.prototype.click = function() {
          if (this.href.startsWith('mailto:')) window.testMailto = this.href;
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
        that a test has not answered itself, so a test that forgets its own route fails instead of calling the service.
        The abort is a route of the page's context; a route of the page, such as FakeShorteners installs, is used first."""
        for host in SHORTENER_HOSTS:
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

    def fields_are(self, expected, required=()):
        for field in FIELDS:
            with self.subTest(field=field):
                control = self.page.locator(f'#{field}')
                self.assertEqual(control.is_visible(), field in expected)
                self.assertEqual(control.is_disabled(), field not in expected)
                self.assertEqual(control.evaluate('el => el.required'), field in required)
                if field in expected:
                    lang = self.page.locator('html').get_attribute('lang')
                    marker = ('· обязательно' if field in required else '· необязательно') if lang == 'ru' else ('· required' if field in required else '· optional')
                    self.assertEqual(self.page.locator(f'#{field}Requirement').inner_text(), marker)

    def open_editor(self, page=None):
        """Opens the template editor of the page (the test's own by default); selecting a type never opens it."""
        (page or self.page).locator('#templateEditor').evaluate('el => { el.open = true; }')

    def apply_template(self, subject, body):
        self.choose('custom')
        self.open_editor()
        self.page.locator('#templateSubject').fill(subject)
        self.page.locator('#templateBody').fill(body)
        self.assertEqual(self.page.locator('#templateSubject').input_value(), subject)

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

    def record_prompt_defaults(self, accept, page=None):
        """Replaces the default dialog handler of the page (the test's own by default) with one that accepts each
        dialog with its default value when accept is true and dismisses it otherwise. Returns the list that records
        each dialog as (type, message, default_value)."""
        page = page or self.page
        seen = []

        def record(dialog):
            seen.append((dialog.type, dialog.message, dialog.default_value))
            if accept:
                dialog.accept(dialog.default_value)
            else:
                dialog.dismiss()
        page.remove_listener('dialog', accept_dialog)
        page.on('dialog', record)
        return seen

    def stored_own_templates(self, page=None):
        """The own templates stored in the page's preferences."""
        return json.loads(self.storage(page or self.page)[STORAGE_KEY])['ownTemplates']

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

    def load_with_share(self, share='resolve', platform='Linux x86_64'):
        """Reload the page with a stub navigator.share (None removes it) and the given navigator.platform."""
        self.page.add_init_script(f'''(() => {{
          const mode = {json.dumps(share)}, platform = {json.dumps(platform)};
          window.testShares = [];
          Object.defineProperty(Navigator.prototype, 'platform', {{get: () => platform, configurable: true}});
          delete Navigator.prototype.share;
          delete navigator.share;
          if (mode === null) return;
          navigator.share = data => {{
            window.testShares.push(JSON.parse(JSON.stringify(data)));
            if (mode === 'abort') return Promise.reject(new DOMException('Cancelled', 'AbortError'));
            if (mode === 'error') return Promise.reject(new DOMException('Denied', 'NotAllowedError'));
            if (mode === 'undefined-rejection') return Promise.reject(undefined);
            return mode === 'pending' ? new Promise(() => {{}}) : Promise.resolve();
          }};
        }})();''')
        self.page.goto(URL)
        self.choose('custom')
        self.page.locator('#date').fill('2026-10-01')

    def test_default_templates_show_only_referenced_optional_fields(self):
        for key in self.page.evaluate('Object.keys(FLEX_CLAIMER_DATA.templates)'):
            with self.subTest(template=key):
                self.choose(key)
                visible = ['name'] if key == 'accountPause' else ['date', 'start']
                if key == 'overtime':
                    visible.append('end')
                if key in ['forgotCompletion', 'customerNotReceived']:
                    visible.append('details')
                self.fields_are(visible, [] if key == 'accountPause' else ['date'])

    def test_flyout_submenus_stay_within_the_viewport_height(self):
        groups = self.page.locator('#typeMenuList > li:has(> .submenu > li) > .menu-group')
        self.page.locator('#typeButton').click()
        for index in range(groups.count()):
            group = groups.nth(index)
            with self.subTest(group=group.inner_text()):
                group.focus()
                group.press('ArrowRight')
                submenu = group.locator('xpath=following-sibling::ul')
                self.assertNotIn('submenu-inline', submenu.get_attribute('class'))
                box = submenu.bounding_box()
                self.assertGreaterEqual(box['y'], 0)
                self.assertLessEqual(box['y'] + box['height'], self.page.evaluate('innerHeight'))
                self.page.keyboard.press('ArrowLeft')

    def test_my_templates_is_the_last_menu_entry_and_the_page_opens_on_the_first_built_in_type(self):
        page = self.new_page()
        page.goto(URL)
        templates = page.evaluate('FLEX_CLAIMER_DATA.templates')
        built_in_entries = len({t['group'] for t in templates.values() if t.get('group')}) + sum(1 for t in templates.values() if not t.get('group'))
        entries = page.locator('#typeMenuList > li > .menu-entry')
        self.assertEqual(entries.count(), built_in_entries + 1)
        last = entries.nth(built_in_entries)
        self.assertEqual(last.inner_text().replace('›', '').strip(), 'My templates')
        self.assertEqual(page.locator('#type').input_value(), page.locator('#typeMenuList [data-key]').first.get_attribute('data-key'))
        page.locator('#language').select_option('ru')
        self.assertEqual(last.inner_text().replace('›', '').strip(), 'Мои шаблоны')

    def test_with_no_own_templates_my_templates_opens_with_new_template_as_its_only_item_translated(self):
        group = self.page.locator('#typeMenuList > li > .menu-group').last
        submenu = group.locator('xpath=following-sibling::ul')
        for language, label in [('en', 'New template…'), ('ru', 'Новый шаблон…')]:
            for how in ['ArrowRight', 'Enter', 'Space']:
                with self.subTest(language=language, how=how):
                    self.page.locator('#language').select_option(language)
                    self.page.locator('#typeButton').click()
                    group.focus()
                    group.press(how)
                    self.assertTrue(submenu.is_visible())
                    self.assertEqual(group.get_attribute('aria-expanded'), 'true')
                    entry = submenu.locator('.menu-entry')
                    self.assertEqual([text.strip() for text in entry.all_text_contents()], [label])
                    self.assertEqual((entry.get_attribute('role'), entry.get_attribute('aria-checked')), ('menuitem', None))
                    self.assertEqual(self.page.evaluate('document.activeElement.dataset.key'), 'own:new')
                    self.page.keyboard.press('Escape')
                    self.page.keyboard.press('Escape')
                    self.assertTrue(self.page.locator('#typeMenuList').is_hidden())

    def test_new_template_is_the_first_item_of_my_templates_before_the_own_templates(self):
        self.seed_own_templates(self.own_template(1, 'beta'), self.own_template(2, 'Alpha'))
        own_group = self.page.locator('#typeMenuList > li > .menu-group').last.locator('xpath=following-sibling::ul')
        entries = own_group.locator('.menu-entry')
        self.assertEqual([text.strip() for text in entries.all_text_contents()], ['New template…', 'Alpha', 'beta'])
        self.assertEqual([entries.nth(i).get_attribute('role') for i in range(3)], ['menuitem', 'menuitemradio', 'menuitemradio'])
        self.choose(f'own:{1:016x}')
        self.assertEqual([text.strip() for text in entries.all_text_contents()], ['New template…', 'Alpha', 'beta'])
        self.assertEqual(entries.first.get_attribute('aria-checked'), None)

    def open_new_template(self, how='Enter'):
        """Opens the "New template…" dialog from the type menu, activating the item by the given key or by a click."""
        self.page.locator('#typeButton').click()
        group = self.page.locator('#typeMenuList > li > .menu-group').last
        group.focus()
        group.press('ArrowRight')
        item = self.page.locator('[data-key="own:new"]')
        if how == 'click':
            item.click()
        else:
            item.press(how)

    def test_new_template_opens_the_new_template_dialog_and_keeps_the_issue_type_and_the_email(self):
        email = (self.page.locator('#subject').input_value(), self.page.locator('#body').input_value())
        changes = self.page.evaluate("window.typeChanges = 0; document.getElementById('type').addEventListener('change', () => window.typeChanges++)")
        dialog = self.page.locator('#newTemplateDialog')
        for how in ['Enter', 'Space', 'click']:
            with self.subTest(how=how):
                self.open_new_template(how)
                self.assertTrue(dialog.is_visible())
                self.assertTrue(self.page.locator('#typeMenuList').is_hidden())
                self.assertEqual(dialog.locator('h2').inner_text(), 'New template')
                self.assertEqual(self.page.locator('#type').input_value(), 'custom')
                self.assertEqual(self.page.evaluate('window.typeChanges'), 0)
                self.assertEqual((self.page.locator('#subject').input_value(), self.page.locator('#body').input_value()), email)
                self.page.locator('#newTemplateCancel').click()
                self.assertTrue(dialog.is_hidden())

    def base_choices(self):
        """The "Base template" choices of the New template dialog: ['option', label, value] or ['group', label, [[label, value]…]]."""
        return self.page.evaluate("""[...document.getElementById('newTemplateBase').children].map(child => child.tagName === 'OPTGROUP' ?
          ['group', child.label, [...child.children].map(option => [option.textContent, option.value])] : ['option', child.textContent, child.value])""")

    def menu_choices(self):
        """The selectable entries of the type menu in the shape of base_choices, keyed by their menu keys."""
        return self.page.evaluate("""[...document.querySelectorAll('#typeMenuList > li')].map(item => {
          const group = item.querySelector(':scope > .menu-group'), label = entry => entry.querySelector('.menu-label').textContent;
          return group ? ['group', label(group), [...item.querySelectorAll('.menu-item')].map(leaf => [label(leaf), leaf.dataset.key])] :
            ['option', label(item.firstElementChild), item.firstElementChild.dataset.key];
        })""")

    def test_the_base_choices_are_blank_then_the_built_in_templates_as_in_the_menu_then_the_own_templates(self):
        self.seed_own_templates(self.own_template(1, 'beta'), self.own_template(2, 'Alpha'))
        for language, blank in [('en', 'Blank'), ('ru', 'Пустой')]:
            with self.subTest(language=language):
                self.page.locator('#language').select_option(language)
                self.open_new_template()
                choices = self.base_choices()
                self.assertEqual(choices, [['option', blank, ''], *self.menu_choices()])
                self.assertEqual(choices[-1], ['group', 'Мои шаблоны' if language == 'ru' else 'My templates',
                                               [['Alpha', f'own:{2:016x}'], ['beta', f'own:{1:016x}']]])
                self.assertGreater(len([choice for choice in choices if choice[0] == 'group']), 1)
                self.assertIn('option', [choice[0] for choice in choices[1:]])
                self.page.keyboard.press('Escape')

    def test_the_base_choice_preselects_the_current_template(self):
        self.seed_own_templates(self.own_template(1, 'Late arrival'))
        base = self.page.locator('#newTemplateBase')
        for key in ['accountPause', f'own:{1:016x}', 'custom']:
            with self.subTest(key=key):
                self.choose(key)
                self.open_new_template()
                self.assertEqual(base.input_value(), key)
                self.page.keyboard.press('Escape')
        self.open_link(self.page, self.make_link({'template': {'key': 'accountPause', 'subject': 'Link subject', 'body': 'Link body'}}))
        expect(self.page.locator('#templateSubject')).to_have_value('Link subject')
        self.open_new_template()
        self.assertEqual(base.input_value(), 'accountPause')

    def create_template(self, name, base=None):
        """Opens the New template dialog, enters the name, chooses the base by value unless None and selects Create."""
        self.open_new_template()
        self.page.locator('#newTemplateName').fill(name)
        if base is not None:
            self.page.locator('#newTemplateBase').select_option(base)
        self.page.locator('#newTemplateCreate').click()

    def assert_created(self, name, subject, body):
        """Checks that the own template just created is selected, listed and open in the editor, the dialog closed."""
        made = next(own for own in self.stored_own_templates() if own['name'] == name)
        self.assertTrue(self.page.locator('#newTemplateDialog').is_hidden())
        self.assertEqual(self.page.locator('#type').input_value(), f'own:{made["id"]}')
        self.assertEqual(self.page.locator('#typeButtonText').inner_text(), name)
        self.assertIn(name, self.own_menu_names())
        self.assertTrue(self.page.locator('#templateEditor').evaluate('el => el.open'))
        self.assertEqual(self.editor_text(), (subject, body))
        self.assertEqual(self.page.locator('#templateStatus').inner_text(), 'Template saved in this browser.')
        return made

    def test_create_from_a_built_in_base_stores_its_shipped_text_as_the_base_and_opens_it_in_the_editor(self):
        builtin = self.page.evaluate('FLEX_CLAIMER_DATA.templates.accountPause')
        self.page.locator('#templateBody').fill('An edit of the current template')
        self.create_template('  Paused account ', 'accountPause')
        made = self.assert_created('Paused account', builtin['subject'], builtin['body'])
        self.assertEqual(self.stored_own_templates(), [{'id': made['id'], 'name': 'Paused account', 'subject': builtin['subject'], 'body': builtin['body'],
                                                        'base': {'key': 'accountPause', 'subject': builtin['subject'], 'body': builtin['body']}}])
        self.assertRegex(made['id'], r'^[0-9a-f]{16}$')

    def test_create_from_an_own_base_stores_its_stored_text_and_links_it_by_id(self):
        source = self.own_template(1, 'Late arrival', 'Stored {{station}}', 'Stored body')
        self.seed_own_templates(source)
        self.create_template('Late arrival, copy', f'own:{1:016x}')
        made = self.assert_created('Late arrival, copy', 'Stored {{station}}', 'Stored body')
        self.assertEqual(self.stored_own_templates(), [source, {'id': made['id'], 'name': 'Late arrival, copy', 'subject': 'Stored {{station}}',
                                                                'body': 'Stored body', 'base': {'id': source['id'], 'subject': 'Stored {{station}}', 'body': 'Stored body'}}])
        self.assertNotEqual(made['id'], source['id'])
        self.assertEqual(self.own_menu_names(), ['Late arrival', 'Late arrival, copy'])

    def test_create_from_blank_stores_an_empty_template_without_a_base_and_opens_it_empty(self):
        self.create_template('From scratch', '')
        made = self.assert_created('From scratch', '', '')
        self.assertEqual(self.stored_own_templates(), [{'id': made['id'], 'name': 'From scratch', 'subject': '', 'body': ''}])
        self.open_link(self.page, URL)
        self.choose(f'own:{made["id"]}')
        self.assertEqual(self.editor_text(), ('', ''))

    def test_an_own_template_made_from_blank_opens_with_both_save_buttons_disabled_and_the_empty_text_error_when_selected(self):
        self.create_template('From scratch', '')
        made = self.assert_created('From scratch', '', '')
        self.assertTrue(self.page.locator('#saveOwnTemplate').is_disabled())
        self.assertTrue(self.page.locator('#saveAsTemplate').is_disabled())
        self.open_link(self.page, URL)
        self.open_editor()
        self.choose(f'own:{made["id"]}')
        self.assertEqual(self.page.locator('#templateStatus').inner_text(), 'Enter a template subject and body.')
        self.assertTrue(self.page.locator('#saveOwnTemplate').is_disabled())
        self.assertTrue(self.page.locator('#saveAsTemplate').is_disabled())

    def test_create_keeps_manual_email_edits_with_the_update_from_template_notice(self):
        self.page.locator('#body').fill('My manual draft')
        self.create_template('Paused account', 'accountPause')
        self.assertEqual(self.page.locator('#body').input_value(), 'My manual draft')
        self.assertTrue(self.page.locator('#pendingNotice').is_visible())
        self.page.locator('#regenerate').click()
        self.assertTrue(self.page.locator('#pendingNotice').is_hidden())
        self.assertNotEqual(self.page.locator('#body').input_value(), 'My manual draft')

    def test_an_empty_or_too_long_name_shows_why_in_the_dialog_which_stays_open_and_nothing_is_stored(self):
        statuses = {'en': ('Enter a template name.', 'The template name can be at most 80 characters long.'),
                    'ru': ('Введи название шаблона.', 'Название шаблона может быть не длиннее 80 символов.')}
        for language, (empty, too_long) in statuses.items():
            for name, status in [('   ', empty), ('b' * 81, too_long)]:
                with self.subTest(language=language, name=name):
                    self.page.locator('#language').select_option(language)
                    self.create_template(name)
                    self.assertTrue(self.page.locator('#newTemplateDialog').is_visible())
                    self.assertEqual(self.page.locator('#newTemplateStatus').inner_text(), status)
                    self.assertEqual(self.page.locator('#templateStatus').inner_text(), '')
                    self.assertEqual(json.loads(self.storage(self.page).get(STORAGE_KEY, '{}')).get('ownTemplates', []), [])
                    self.assertEqual(self.page.locator('#type').input_value(), 'custom')
                    self.page.locator('#newTemplateCancel').click()

    def test_a_name_of_an_existing_own_template_asks_to_replace_it_and_no_keeps_the_dialog_open(self):
        existing, other = self.own_template(1, 'Late arrival', 'Old subject', 'Old body'), self.own_template(2, 'Other')
        self.seed_own_templates(existing, other)
        builtin = self.page.evaluate('FLEX_CLAIMER_DATA.templates.accountPause')
        dialogs = self.answer_dialogs(None, '')
        question = ('confirm', 'An own template named “Late arrival” already exists. Replace it?')
        self.create_template(' late ARRIVAL ', 'accountPause')
        self.assertEqual(dialogs, [question])
        self.assertTrue(self.page.locator('#newTemplateDialog').is_visible())
        self.assertEqual(self.stored_own_templates(), [existing, other])
        self.page.locator('#newTemplateCreate').click()
        self.assertEqual(dialogs, [question] * 2)
        self.assert_created('late ARRIVAL', builtin['subject'], builtin['body'])
        self.assertEqual(self.stored_own_templates(), [{'id': existing['id'], 'name': 'late ARRIVAL', 'subject': builtin['subject'], 'body': builtin['body'],
                                                        'base': {'key': 'accountPause', 'subject': builtin['subject'], 'body': builtin['body']}}, other])
        self.assertEqual(self.own_menu_names(), ['late ARRIVAL', 'Other'])

    def test_the_replace_question_of_create_names_the_templates_based_on_the_replaced_one(self):
        other = self.own_template(1, 'Other')
        self.seed_own_templates(other, self.based_on_own(2, 'Copy', other))
        dialogs = self.answer_dialogs(None)
        self.create_template('other')
        self.assertEqual(dialogs, [('confirm', 'An own template named “Other” already exists. Replace it?\n'
                                               'It is the base template of: Copy. They will follow the new text.')])
        self.assertTrue(self.page.locator('#newTemplateDialog').is_visible())

    def test_the_replace_question_names_the_templates_based_on_the_replaced_one_in_russian(self):
        other = self.own_template(1, 'Other')
        self.seed_own_templates(other, self.based_on_own(2, 'Copy', other))
        self.page.locator('#language').select_option('ru')
        dialogs = self.answer_dialogs(None)
        self.create_template('other')
        self.assertEqual(dialogs, [('confirm', 'Свой шаблон «Other» уже есть. Заменить его?\n'
                                               'Он базовый для: Copy. Они будут следовать за новым текстом.')])

    def test_cancel_and_escape_close_the_new_template_dialog_and_store_nothing(self):
        for how in ['Cancel', 'Escape']:
            with self.subTest(how=how):
                self.open_new_template()
                self.page.locator('#newTemplateName').fill('Not stored')
                if how == 'Cancel':
                    self.page.locator('#newTemplateCancel').click()
                else:
                    self.page.locator('#newTemplateName').press('Escape')
                self.assertTrue(self.page.locator('#newTemplateDialog').is_hidden())
                self.assertEqual(json.loads(self.storage(self.page).get(STORAGE_KEY, '{}')).get('ownTemplates', []), [])
                self.assertEqual(self.own_menu_names(), [])
                self.assertEqual(self.page.locator('#type').input_value(), 'custom')
                self.open_new_template()
                self.assertEqual(self.page.locator('#newTemplateName').input_value(), '')
                self.page.locator('#newTemplateCancel').click()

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

    def test_the_editor_of_an_own_template_based_on_a_built_in_one_shows_its_translated_label_and_the_use_base_button(self):
        self.seed_own_templates(self.based_on_builtin(1, 'Paused', 'accountPause'))
        self.choose(f'own:{1:016x}')
        self.open_editor()
        self.assertEqual(self.base_line(), 'Made from: Seven-day account pause — canceled blocks')
        self.assertEqual(self.page.locator('#useBaseText').inner_text(), 'Use base template text')
        self.page.locator('#language').select_option('ru')
        self.assertEqual(self.base_line(), 'Сделан из шаблона: Пауза аккаунта на 7 дней — отменённые блоки')
        self.assertEqual(self.page.locator('#useBaseText').inner_text(), 'Взять текст базового шаблона')

    def test_the_editor_of_an_own_template_based_on_an_own_one_shows_its_name_as_typed_and_untranslated(self):
        source = self.own_template(1, 'Cancel')
        self.seed_own_templates(source, self.based_on_own(2, 'Copy', source))
        self.page.locator('#language').select_option('ru')
        self.choose(f'own:{2:016x}')
        self.open_editor()
        self.assertEqual(self.base_line(), 'Сделан из шаблона: Cancel')
        self.page.locator('#language').select_option('en')
        self.page.locator('#language').select_option('ru')
        self.assertEqual(self.base_line(), 'Сделан из шаблона: Cancel')
        self.assertTrue(self.page.locator('#useBaseText').is_visible())

    def test_no_made_from_line_or_use_base_button_for_built_in_link_and_unbased_own_templates(self):
        self.seed_own_templates(self.based_on_builtin(1, 'Paused', 'accountPause'), self.own_template(2, 'Unbased'))
        self.open_editor()
        for key in ['custom', 'accountPause', f'own:{2:016x}']:
            with self.subTest(key=key):
                self.choose(f'own:{1:016x}')
                self.choose(key)
                self.assertIsNone(self.base_line())
                self.assertTrue(self.page.locator('#useBaseText').is_hidden())
        self.choose('custom')
        before = self.page.evaluate('location.hash')
        self.page.locator('#templateBody').fill('A link edit')
        self.page.wait_for_function('before => location.hash !== before', arg=before)
        self.open_link(self.page, self.page.url)
        self.assertEqual(self.editor_text()[1], 'A link edit')
        self.open_editor()
        self.assertIsNone(self.base_line())

    def assert_took_base_text(self):
        """Selects the "Use base template text" button of the editor on an own template 1 named "Pay $& more" based on
        the built-in accountPause with an old recorded text, with a manual email edit: checks that the template and
        its recorded base text became the shipped text, and that the email edit stays with the "Update from template"
        notice."""
        builtin = self.page.evaluate('FLEX_CLAIMER_DATA.templates.accountPause')
        self.page.locator('#body').fill('My manual draft')
        self.assertIsNotNone(self.base_note())
        self.page.locator('#useBaseText').click()
        self.assertIsNone(self.base_note())
        self.assertEqual(self.stored_own_templates(), [{'id': f'{1:016x}', 'name': 'Pay $& more', 'subject': builtin['subject'], 'body': builtin['body'],
                                                        'base': {'key': 'accountPause', 'subject': builtin['subject'], 'body': builtin['body']}}])
        self.assertEqual(self.editor_text(), (builtin['subject'], builtin['body']))
        self.assertEqual(self.page.locator('#templateStatus').inner_text(), 'Template saved in this browser.')
        self.assertEqual(self.page.locator('#body').input_value(), 'My manual draft')
        self.assertTrue(self.page.locator('#pendingNotice').is_visible())

    def test_use_base_template_text_in_the_editor_takes_the_current_text_of_the_base(self):
        self.seed_own_templates(self.based_on_builtin(1, 'Pay $& more', 'accountPause', 'Old subject', 'Old body'))
        self.choose(f'own:{1:016x}')
        self.open_editor()
        self.assert_took_base_text()

    def test_use_base_template_text_asks_nothing_and_takes_the_text_at_once(self):
        builtin = self.page.evaluate('FLEX_CLAIMER_DATA.templates.accountPause')
        self.seed_own_templates(self.based_on_builtin(1, 'Pay $& more', 'accountPause', 'Old subject', 'Old body'))
        self.choose(f'own:{1:016x}')
        self.open_editor()
        dialogs = self.answer_dialogs(None)
        self.page.locator('#useBaseText').click()
        self.assertEqual(dialogs, [])
        self.assertEqual(self.editor_text(), (builtin['subject'], builtin['body']))
        self.assertEqual(self.stored_own_templates()[0]['subject'], builtin['subject'])

    def test_use_base_template_text_takes_the_current_text_of_an_own_base(self):
        source = self.own_template(1, 'Source', 'Source subject', 'Source body')
        stale = {**self.own_template(2, 'Copy', 'Old subject', 'Old body'), 'base': {'id': source['id'], 'subject': 'Old subject', 'body': 'Old body'}}
        self.seed_own_templates(source, stale)
        self.choose(f'own:{2:016x}')
        self.open_editor()
        self.page.locator('#body').fill('My manual draft')
        self.assertIsNotNone(self.base_note())
        self.page.locator('#useBaseText').click()
        self.assertIsNone(self.base_note())
        self.assertEqual(self.stored_own_templates(), [source, {**stale, 'subject': 'Source subject', 'body': 'Source body',
                                                                'base': {'id': source['id'], 'subject': 'Source subject', 'body': 'Source body'}}])
        self.assertEqual(self.editor_text(), ('Source subject', 'Source body'))
        self.assertEqual(self.page.locator('#body').input_value(), 'My manual draft')
        self.assertTrue(self.page.locator('#pendingNotice').is_visible())

    def base_note(self):
        """The text of the note that the base template has changed, or None while it is hidden."""
        note = self.page.locator('#baseNotice')
        return note.inner_text().split('\n')[0].strip() if note.is_visible() else None

    def test_the_base_note_shows_under_the_menu_with_only_a_hide_button_while_a_built_in_base_differs_from_its_recorded_text_also_with_the_editor_closed(self):
        self.seed_own_templates(self.based_on_builtin(1, 'Changed', 'accountPause', 'Old subject', 'Old body'), self.based_on_builtin(2, 'Same', 'accountPause'))
        self.page.locator('#templateEditor').evaluate('el => { el.open = false; }')
        self.assertIsNone(self.base_note())
        self.choose(f'own:{1:016x}')
        self.assertEqual(self.base_note(), 'Its base template has changed since this template took its text.')
        self.assertEqual(self.page.locator('#baseNotice button').all_inner_texts(), ['Hide'])
        self.assertFalse(self.page.locator('#templateEditor').evaluate('el => el.open'))
        self.choose(f'own:{2:016x}')
        self.assertIsNone(self.base_note())
        self.choose('accountPause')
        self.assertIsNone(self.base_note())
        self.page.locator('#language').select_option('ru')
        self.choose(f'own:{1:016x}')
        self.assertEqual(self.base_note(), 'Базовый шаблон изменился с тех пор, как этот шаблон взял его текст.')
        self.assertEqual(self.page.locator('#baseNotice button').all_inner_texts(), ['Скрыть'])

    def test_the_base_note_shows_once_save_on_the_base_own_template_changes_its_text(self):
        source = self.own_template(1, 'Source')
        self.seed_own_templates(source, self.based_on_own(2, 'Copy', source))
        self.choose(f'own:{2:016x}')
        self.assertIsNone(self.base_note())
        self.choose(f'own:{1:016x}')
        self.page.locator('#templateBody').fill('Changed source body')
        self.page.locator('#saveOwnTemplate').click()
        self.assertIsNone(self.base_note())
        self.choose(f'own:{2:016x}')
        self.assertEqual(self.base_note(), 'Its base template has changed since this template took its text.')

    def test_hide_dismisses_the_base_note_for_good_until_the_base_changes_once_more(self):
        source = self.own_template(1, 'Source', 'Source subject', 'Source body')
        stale = {**self.own_template(2, 'Copy', 'Old subject', 'Old body'), 'base': {'id': source['id'], 'subject': 'Old subject', 'body': 'Old body'}}
        self.seed_own_templates(source, stale)
        self.choose(f'own:{2:016x}')
        self.assertIsNotNone(self.base_note())
        self.page.locator('#hideBaseNotice').click()
        self.assertIsNone(self.base_note())
        self.assertEqual(self.page.locator('#templateStatus').inner_text(), '')
        self.assertEqual(self.stored_own_templates(), [source, {**stale, 'base': {**stale['base'], 'hidden': {'subject': 'Source subject', 'body': 'Source body'}}}])
        self.open_link(self.page, URL)
        self.choose(f'own:{2:016x}')
        self.assertIsNone(self.base_note())
        self.choose(f'own:{1:016x}')
        self.open_editor()
        self.page.locator('#templateBody').fill('Changed source body')
        self.page.locator('#saveOwnTemplate').click()
        self.choose(f'own:{2:016x}')
        self.assertEqual(self.base_note(), 'Its base template has changed since this template took its text.')

    def test_hide_dismisses_the_base_note_of_a_built_in_base_until_the_built_in_text_differs_from_the_hidden_one(self):
        builtin = self.page.evaluate('FLEX_CLAIMER_DATA.templates.accountPause')
        stale = self.based_on_builtin(1, 'Changed', 'accountPause', 'Old subject', 'Old body')
        self.seed_own_templates(stale)
        self.choose(f'own:{1:016x}')
        self.assertIsNotNone(self.base_note())
        self.page.locator('#hideBaseNotice').click()
        self.assertIsNone(self.base_note())
        self.assertEqual(self.page.locator('#templateStatus').inner_text(), '')
        self.assertEqual(self.stored_own_templates(), [{**stale, 'base': {**stale['base'], 'hidden': {'subject': builtin['subject'], 'body': builtin['body']}}}])
        self.open_link(self.page, URL)
        self.choose(f'own:{1:016x}')
        self.assertIsNone(self.base_note())
        # A shipped text that changed again since the hidden one shows the note again.
        self.seed_own_templates({**stale, 'base': {**stale['base'], 'hidden': {'subject': 'Older subject', 'body': 'Older body'}}})
        self.choose(f'own:{1:016x}')
        self.assertEqual(self.base_note(), 'Its base template has changed since this template took its text.')

    def test_creating_a_template_from_one_with_the_base_note_selects_it_without_the_note(self):
        self.seed_own_templates(self.based_on_builtin(1, 'Changed', 'accountPause', 'Old subject', 'Old body'))
        self.choose(f'own:{1:016x}')
        self.assertIsNotNone(self.base_note())
        self.create_template('Made from changed', f'own:{1:016x}')
        self.assert_created('Made from changed', 'Old subject', 'Old body')
        self.assertIsNone(self.base_note())
        self.assertEqual(self.base_line(), 'Made from: Changed')

    def test_an_own_template_whose_base_is_gone_on_load_keeps_its_text_and_loses_the_link_at_the_next_save(self):
        removed_type = {**self.own_template(1, 'Removed type', 'Kept subject 1', 'Kept body 1'),
                        'base': {'key': 'removedIssueType', 'subject': 'Old subject', 'body': 'Old body'}}
        missing_own = {**self.own_template(2, 'Missing own', 'Kept subject 2', 'Kept body 2'),
                       'base': {'id': f'{9:016x}', 'subject': 'Old subject', 'body': 'Old body'}}
        self.seed_own_templates(removed_type, missing_own)
        self.open_editor()
        for number in [1, 2]:
            with self.subTest(number=number):
                self.choose(f'own:{number:016x}')
                self.assertEqual(self.editor_text(), (f'Kept subject {number}', f'Kept body {number}'))
                self.assertIsNone(self.base_line())
                self.assertIsNone(self.base_note())
        self.page.locator('#language').select_option('ru')
        self.assertEqual(self.stored_own_templates(), [self.own_template(1, 'Removed type', 'Kept subject 1', 'Kept body 1'),
                                                       self.own_template(2, 'Missing own', 'Kept subject 2', 'Kept body 2')])

    def test_stored_replacements_of_built_in_templates_are_ignored_and_dropped_at_the_next_save(self):
        builtins = self.page.evaluate('FLEX_CLAIMER_DATA.templates')
        kept = {'name': 'Ann Driver', 'language': 'en', 'addresses': {'custom': 'mine@example.com'}}
        plain = self.new_page(kept)
        plain.reload()
        first = plain.locator('#type').input_value()
        email = (plain.locator('#subject').input_value(), plain.locator('#body').input_value())
        replacements = {key: {'subject': 'Saved subject', 'body': 'Saved body'} for key in ('custom', first)}
        page = self.new_page({'templates': replacements, **kept})
        page.reload()
        self.assertEqual(page.locator('#type').input_value(), first)
        self.assertEqual((page.locator('#templateSubject').input_value(), page.locator('#templateBody').input_value()),
                         (builtins[first]['subject'], builtins[first]['body']))
        self.assertEqual((page.locator('#subject').input_value(), page.locator('#body').input_value()), email)
        page.locator('#typeButton').click()
        page.locator('[data-key="custom"]').focus()
        page.locator('[data-key="custom"]').press('Enter')
        self.assertEqual((page.locator('#templateSubject').input_value(), page.locator('#templateBody').input_value()),
                         (builtins['custom']['subject'], builtins['custom']['body']))
        page.locator('#language').select_option('ru')
        self.assertEqual(json.loads(self.storage(page)[STORAGE_KEY]), {**kept, 'language': 'ru', 'ownTemplates': []})

    def test_template_edits_and_discarding_them_update_fields_and_the_page_without_a_link_opens_the_built_in_template(self):
        self.apply_template('Station {{station}}', '{{#if details}}More information provided.{{/if}}')
        self.fields_are(['station', 'details'])
        self.open_link(self.page, URL)
        self.choose('custom')
        self.fields_are(['date', 'start'], ['date'])
        self.apply_template('General request', 'Hello support.')
        self.fields_are([])
        self.page.locator('#discardTemplateEdits').click()
        self.fields_are(['date', 'start'], ['date'])

    def test_a_valid_template_edit_rebuilds_the_email_and_its_fields_at_once(self):
        self.page.locator('#templateSubject').fill('Station {{station}}')
        self.page.locator('#templateBody').fill('Day {{req:weekday}} at {{station}}.')
        self.fields_are(['station'])
        self.custom_fields_are(['weekday'], ['weekday'])
        self.page.locator('#station').fill('DAX5')
        self.custom_field('weekday').fill('Monday')
        self.assertEqual(self.page.locator('#subject').input_value(), 'Station DAX5')
        self.assertIn('Day Monday at DAX5.', self.page.locator('#body').input_value())
        self.assertEqual(self.page.locator('#draftBadge').inner_text(), 'Template')
        self.assertFalse(self.page.locator('#pendingNotice').is_visible())

    def test_a_template_edit_keeps_manual_email_edits_until_update_from_template(self):
        self.page.locator('#body').fill('My manual draft')
        self.page.locator('#templateSubject').fill('Station {{station}}')
        self.page.locator('#templateBody').fill('Hello from {{station}}.')
        self.fields_are(['station'])
        self.assertEqual(self.page.locator('#body').input_value(), 'My manual draft')
        self.assertEqual(self.page.locator('#draftBadge').inner_text(), 'Edited by you')
        self.assertTrue(self.page.locator('#pendingNotice').is_visible())
        self.page.locator('#station').fill('DAX5')
        self.page.locator('#regenerate').click()
        self.assertEqual(self.page.locator('#subject').input_value(), 'Station DAX5')
        self.assertIn('Hello from DAX5.', self.page.locator('#body').input_value())
        self.assertFalse(self.page.locator('#pendingNotice').is_visible())

    def type_over(self, part, find, text, page=None):
        """Selects the first occurrence of find in the subject or body (part is its id) and types text over it with
        the keyboard, as the driver edits the email."""
        page = page or self.page
        field = page.locator(f'#{part}')
        start = field.input_value().index(find)
        field.evaluate('(el, [start, end]) => { el.focus(); el.setSelectionRange(start, end); }', [start, start + len(find)])
        page.keyboard.type(text)

    def test_a_field_change_updates_an_edited_email_and_keeps_the_manual_edits(self):
        self.apply_template('Late {{date}}', 'Hello.\n\nOn {{date}} I was late.')
        self.type_over('body', 'Hello.', 'Hi team,')
        self.type_over('subject', 'Late', 'Very late')
        self.page.locator('#date').fill('2026-10-02')
        self.assertEqual(self.page.locator('#subject').input_value(), 'Very late October 2, 2026')
        self.assertEqual(self.page.locator('#body').input_value(), 'Hi team,\n\nOn October 2, 2026 I was late.\n\nThank you,')
        self.assertEqual(self.page.locator('#draftBadge').inner_text(), 'Edited by you')
        self.assertFalse(self.page.locator('#pendingNotice').is_visible())

    def test_undoing_a_manual_edit_with_the_browser_undo_counts_as_a_manual_edit_and_keeps_the_date_bound(self):
        self.apply_template('Late {{date}}', 'On {{date}}.')
        self.type_over('body', 'On', 'Since')
        # Each typed key is its own undo step: five undos take "Since" back to "On".
        for _ in range(len('Since')):
            self.page.keyboard.press('Control+z')
        self.assertEqual(self.page.locator('#body').input_value(), 'On October 1, 2026.\n\nThank you,')
        self.assertEqual(self.page.locator('#draftBadge').inner_text(), 'Edited by you')
        self.assertTrue(self.page.locator('#resetEdits').is_visible())
        self.page.locator('#date').fill('2026-10-02')
        self.assertEqual(self.page.locator('#body').input_value(), 'On October 2, 2026.\n\nThank you,')

    def test_a_value_retyped_in_the_email_keeps_the_drivers_text_while_its_other_values_follow_the_field(self):
        self.apply_template('Late {{date}}', 'From {{date}} on.')
        self.type_over('body', 'October 1, 2026', 'Oct 1')
        self.page.locator('#date').fill('2026-10-02')
        self.assertEqual(self.page.locator('#subject').input_value(), 'Late October 2, 2026')
        self.assertEqual(self.page.locator('#body').input_value(), 'From Oct 1 on.\n\nThank you,')

    def test_a_conditional_paragraph_comes_back_with_its_manual_edits(self):
        self.apply_template('Late', 'Hi.\n\n{{#unless start}}\nI do not know the start time.\n{{/unless}}\nBye.')
        self.type_over('body', 'the start time', 'when it started')
        self.page.locator('#start').fill('09:00')
        self.assertEqual(self.page.locator('#body').input_value(), 'Hi.\n\nBye.\n\nThank you,')
        self.page.locator('#start').fill('')
        self.assertEqual(self.page.locator('#body').input_value(), 'Hi.\n\nI do not know when it started.\nBye.\n\nThank you,')

    def test_update_from_template_shows_next_to_the_badge_while_the_email_has_manual_edits_and_drops_them(self):
        self.apply_template('Late {{date}}', 'On {{date}}.')
        button = self.page.locator('#resetEdits')
        self.assertFalse(button.is_visible())
        self.type_over('body', 'On', 'Since')
        self.assertTrue(button.is_visible())
        self.assertEqual(button.inner_text(), 'Update from template')
        self.page.locator('#language').select_option('ru')
        self.assertEqual(button.inner_text(), 'Обновить из шаблона')
        self.page.locator('#language').select_option('en')
        button.click()
        self.assertEqual(self.page.locator('#body').input_value(), 'On October 1, 2026.\n\nThank you,')
        self.assertEqual(self.page.locator('#draftBadge').inner_text(), 'Template')
        self.assertFalse(button.is_visible())
        self.page.locator('#date').fill('2026-10-02')
        self.assertEqual(self.page.locator('#body').input_value(), 'On October 2, 2026.\n\nThank you,')

    def test_a_template_change_keeps_the_edited_email_following_its_fields_and_names_the_template_in_its_notice(self):
        self.apply_template('Late {{date}}', 'On {{date}}.')
        self.type_over('body', 'On', 'Since')
        self.page.locator('#templateBody').fill('Bye {{date}}.')
        self.assertEqual(self.page.locator('#pendingNotice span').inner_text(),
                         'The template has changed. Update the email to use it. This will replace your manual edits.')
        self.page.locator('#date').fill('2026-10-02')
        self.assertEqual(self.page.locator('#body').input_value(), 'Since October 2, 2026.\n\nThank you,')
        self.assertTrue(self.page.locator('#pendingNotice').is_visible())
        self.page.locator('#createEmail').click()
        self.assertEqual(self.page.locator('#error').inner_text(), 'The template has changed. Select “Update from template”, then review the email.')
        self.assertIsNone(self.mailto())
        self.page.locator('#language').select_option('ru')
        self.assertEqual(self.page.locator('#pendingNotice span').inner_text(),
                         'Шаблон изменился. Обнови письмо, чтобы применить его. Твои правки при этом будут заменены.')
        self.page.locator('#language').select_option('en')
        self.page.locator('#regenerate').click()
        self.assertEqual(self.page.locator('#body').input_value(), 'Bye October 2, 2026.\n\nThank you,')
        self.assertFalse(self.page.locator('#pendingNotice').is_visible())

    def test_manual_edits_of_a_link_without_bound_values_still_show_the_details_notice_on_a_field_change(self):
        page = self.new_page()
        self.open_link(page, self.make_link({'template': {'key': 'custom', 'subject': 'Late {{date}}', 'body': 'On {{date}}.'},
                                             'edits': {'subject': 'Late', 'body': 'Old draft'}}))
        expect(page.locator('#body')).to_have_value('Old draft')
        page.locator('#date').fill('2026-10-02')
        self.assertEqual(page.locator('#body').input_value(), 'Old draft')
        self.assertTrue(page.locator('#pendingNotice').is_visible())
        self.assertEqual(page.locator('#pendingNotice span').inner_text(),
                         'The block details have changed. Update the email to use them. This will replace your manual edits.')
        page.locator('#createEmail').click()
        self.assertEqual(page.locator('#error').inner_text(), 'The details have changed. Select “Update from template”, then review the email.')
        self.assertTrue(page.locator('#resetEdits').is_visible())

    def test_a_template_change_of_a_link_without_bound_values_names_the_template_even_after_a_field_change(self):
        page = self.new_page()
        self.open_link(page, self.make_link({'template': {'key': 'custom', 'subject': 'Late {{date}}', 'body': 'On {{date}}.'},
                                             'edits': {'subject': 'Late', 'body': 'Old draft'}}))
        expect(page.locator('#body')).to_have_value('Old draft')
        self.open_editor(page)
        page.locator('#templateBody').fill('Bye {{date}}.')
        self.assertEqual(page.locator('#pendingNotice span').inner_text(),
                         'The template has changed. Update the email to use it. This will replace your manual edits.')
        page.locator('#date').fill('2026-10-02')
        self.assertEqual(page.locator('#pendingNotice span').inner_text(),
                         'The template has changed. Update the email to use it. This will replace your manual edits.')
        page.locator('#createEmail').click()
        self.assertEqual(page.locator('#error').inner_text(), 'The template has changed. Select “Update from template”, then review the email.')

    def test_a_share_link_carries_the_bound_values_so_the_recipients_field_change_updates_the_senders_edited_email(self):
        self.apply_template('Late {{date}}', 'Hello.\n\n{{#unless start}}\nNo start time.\n{{/unless}}\nOn {{date}}, {{name}}.')
        self.page.locator('#name').fill('Sender Person')
        self.page.locator('#name').blur()
        self.type_over('body', 'Hello.', 'Hi, Sender Person here.')
        self.type_over('body', 'No start', 'No start known')
        self.page.locator('#start').fill('09:00')
        decoded = self.address_link(self.page, lambda decoded: 'model' in decoded['state'].get('edits', {}))
        self.assertNotIn('Sender Person', json.dumps(decoded['state'], ensure_ascii=False))
        self.assertEqual(decoded['problems'], [])

        page = self.new_page({'name': 'Receiver Person'})
        self.open_link(page, self.page.evaluate('location.href'))
        expect(page.locator('#body')).to_have_value('Hi, Receiver Person here.\n\nOn October 1, 2026, Receiver Person.')
        self.assertEqual(page.locator('#draftBadge').inner_text(), 'Edited by you')
        page.locator('#date').fill('2026-10-02')
        page.locator('#start').fill('')
        self.assertEqual(page.locator('#body').input_value(),
                         'Hi, Receiver Person here.\n\nNo start known time.\nOn October 2, 2026, Receiver Person.')
        self.assertEqual(page.locator('#subject').input_value(), 'Late October 2, 2026')
        self.assertFalse(page.locator('#pendingNotice').is_visible())

    def test_a_link_with_damaged_bound_values_opens_its_manual_edits_as_text_and_names_them_as_not_restored(self):
        page = self.new_page()
        self.open_link(page, self.make_link({'template': {'key': 'custom', 'subject': 'Late {{date}}', 'body': 'On {{date}}.'},
                                             'edits': {'subject': 'Late', 'body': 'Linked draft', 'model': {'fields': 'date'}}}))
        expect(page.locator('#linkNotice')).to_have_text('Some parts of this link could not be restored: bound values')
        self.assertEqual(page.locator('#body').input_value(), 'Linked draft')
        page.locator('#language').select_option('ru')
        self.assertEqual(page.locator('#linkNotice').inner_text(), 'Не удалось восстановить часть ссылки: связанные значения')

    def test_a_failing_template_keeps_the_last_valid_email_and_shows_the_error_until_fixed(self):
        self.page.locator('#templateSubject').fill('Station {{station}}')
        self.page.locator('#templateBody').fill('Hello from {{station}}.')
        self.page.locator('#station').fill('DAX5')
        email = (self.page.locator('#subject').input_value(), self.page.locator('#body').input_value())
        for body, error in [('Hello {{#if station}}', 'Template error'), ('   ', 'Enter a template subject and body.')]:
            with self.subTest(body=body):
                self.page.locator('#templateBody').fill(body)
                self.assertIn(error, self.page.locator('#templateStatus').inner_text())
                self.assertEqual((self.page.locator('#subject').input_value(), self.page.locator('#body').input_value()), email)
                self.fields_are(['station'])
        self.page.locator('#templateBody').fill('Bye from {{station}}.')
        self.assertEqual(self.page.locator('#templateStatus').inner_text(), '')
        self.assertIn('Bye from DAX5.', self.page.locator('#body').input_value())

    def test_discard_edits_puts_back_the_active_template_and_the_email_follows(self):
        builtin = self.page.evaluate('FLEX_CLAIMER_DATA.templates.custom')
        email = (self.page.locator('#subject').input_value(), self.page.locator('#body').input_value())
        self.page.locator('#templateSubject').fill('Station {{station}}')
        self.page.locator('#templateBody').fill('Hello {{#if station}}')
        self.page.locator('#discardTemplateEdits').click()
        self.assertEqual((self.page.locator('#templateSubject').input_value(), self.page.locator('#templateBody').input_value()),
                         (builtin['subject'], builtin['body']))
        self.assertEqual(self.page.locator('#templateStatus').inner_text(), '')
        self.assertEqual((self.page.locator('#subject').input_value(), self.page.locator('#body').input_value()), email)
        self.fields_are(['date', 'start'], ['date'])
        self.page.locator('#templateBody').fill('Hello from {{station}}.')
        self.page.locator('#body').fill('My manual draft')
        self.page.locator('#discardTemplateEdits').click()
        self.assertEqual(self.page.locator('#body').input_value(), 'My manual draft')
        self.assertTrue(self.page.locator('#pendingNotice').is_visible())
        self.page.locator('#regenerate').click()
        self.assertEqual((self.page.locator('#subject').input_value(), self.page.locator('#body').input_value()), email)

    def test_edits_of_a_built_in_template_apply_to_the_current_email_only(self):
        builtin = self.page.evaluate('FLEX_CLAIMER_DATA.templates.custom')
        shipped = (builtin['subject'], builtin['body'])
        editor = lambda: (self.page.locator('#templateSubject').input_value(), self.page.locator('#templateBody').input_value())
        self.apply_template('Station {{station}}', 'Hello from {{station}}.')
        self.choose('accountPause')
        self.choose('custom')
        self.assertEqual(editor(), shipped)
        self.fields_are(['date', 'start'], ['date'])
        self.apply_template('Station {{station}}', 'Hello from {{station}}.')
        self.open_link(self.page, URL)
        self.choose('custom')
        self.assertEqual(editor(), shipped)
        self.fields_are(['date', 'start'], ['date'])

    def test_the_editor_has_no_apply_and_save_or_restore_default_buttons_in_either_language(self):
        self.open_editor()
        for language, hint, buttons in [('en', 'Edits apply to this email only. To keep them, save them as a separate template.', ['Save', 'Save as a separate template', 'Rename', 'Discard edits', 'Delete template']),
                                        ('ru', 'Правки применяются только к этому письму. Чтобы оставить их, сохрани их как отдельный шаблон.', ['Сохранить', 'Сохранить как отдельный шаблон', 'Переименовать', 'Отменить правки', 'Удалить шаблон'])]:
            with self.subTest(language=language):
                self.page.locator('#language').select_option(language)
                self.assertEqual(self.page.locator('#saveTemplate, #resetTemplate').count(), 0)
                text = self.page.locator('body').inner_text()
                for gone in ['Apply and save', 'Restore default', 'Применить и сохранить', 'Вернуть исходный']:
                    self.assertNotIn(gone, text)
                self.assertIn(hint, text)
                self.assertEqual(self.page.locator('.template-actions button').all_inner_texts(), buttons)
                # On a built-in template the own template's Save, Rename and Delete are hidden.
                self.assertEqual(self.page.locator('.template-actions button:visible').all_inner_texts(), [buttons[1], buttons[3]])

    def test_save_as_a_separate_template_on_an_edited_built_in_template_asks_only_for_a_name_and_selects_it(self):
        builtin = self.page.evaluate('FLEX_CLAIMER_DATA.templates.custom')
        dialogs = self.answer_dialogs('Late arrival')
        self.page.locator('#templateSubject').fill('  Station {{station}} ')
        self.page.locator('#templateBody').fill('Hello from {{station}}.\n')
        self.page.locator('#body').fill('My manual draft')
        self.page.locator('#saveAsTemplate').click()
        self.assertEqual(dialogs, [('prompt', 'Template name:')])
        [saved] = self.stored_own_templates()
        self.assertRegex(saved['id'], r'^[0-9a-f]{16}$')
        self.assertEqual(saved, {'id': saved['id'], 'name': 'Late arrival', 'subject': 'Station {{station}}', 'body': 'Hello from {{station}}.',
                                 'base': {'key': 'custom', 'subject': builtin['subject'], 'body': builtin['body']}})
        key = f'own:{saved["id"]}'
        self.assertEqual(self.page.locator('#type').input_value(), key)
        self.assertEqual(self.page.locator('#typeButtonText').inner_text(), 'Late arrival')
        self.assertEqual(self.page.locator('#typeHint').inner_text(), '')
        own_group = self.page.locator('#typeMenuList > li > .menu-group').last.locator('xpath=following-sibling::ul')
        self.assertEqual(own_group.locator(f'[data-key="{key}"]').get_attribute('aria-checked'), 'true')
        self.assertEqual(self.page.locator('#templateStatus').inner_text(), 'Template saved in this browser.')
        self.assertEqual(self.page.locator('#body').input_value(), 'My manual draft')
        self.choose('custom')
        self.assertEqual((self.page.locator('#templateSubject').input_value(), self.page.locator('#templateBody').input_value()),
                         (builtin['subject'], builtin['body']))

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

    def test_own_templates_are_listed_alphabetically_ignoring_case_with_names_as_typed_and_untranslated(self):
        self.seed_own_templates(self.own_template(1, 'gamma'), self.own_template(2, 'Language'), self.own_template(3, 'beta'), self.own_template(4, 'Alpha'))
        self.assertEqual(self.own_menu_names(), ['Alpha', 'beta', 'gamma', 'Language'])
        self.page.locator('#language').select_option('ru')
        self.choose(f'own:{2:016x}')
        self.assertEqual(self.own_menu_names(), ['Alpha', 'beta', 'gamma', 'Language'])
        self.assertEqual(self.page.locator('#typeButtonText').inner_text(), 'Language')
        self.page.locator('#language').select_option('en')
        self.page.locator('#language').select_option('ru')
        self.assertEqual(self.page.locator('#typeButtonText').inner_text(), 'Language')
        self.assertEqual(self.own_menu_names(), ['Alpha', 'beta', 'gamma', 'Language'])

    def test_picking_an_own_template_builds_the_email_from_it_with_its_fields_and_no_hint(self):
        subject, body = 'Claim {{req:station "DAX5"}}', 'Block {{date}}.\n{{details}}'
        self.seed_own_templates(self.own_template(1, 'Late arrival', subject, body))
        self.assertNotEqual(self.page.locator('#typeHint').inner_text(), '')
        self.choose(f'own:{1:016x}')
        self.fields_are(['date', 'station', 'details'], ['station'])
        self.assertEqual(self.page.locator('#station').input_value(), 'DAX5')
        self.assertEqual((self.page.locator('#templateSubject').input_value(), self.page.locator('#templateBody').input_value()), (subject, body))
        self.assertEqual(self.page.locator('#subject').input_value(), 'Claim DAX5')
        self.assertTrue(self.page.locator('#body').input_value().startswith('Block'))
        self.assertEqual(self.page.locator('#typeHint').inner_text(), '')
        decoded = self.address_link(self.page, lambda decoded: decoded['state'].get('template', {}).get('key') == 'custom')
        self.assertEqual(decoded['state']['template'], {'key': 'custom', 'name': 'Late arrival', 'id': f'{1:016x}', 'subject': subject, 'body': body})

    def test_save_as_a_separate_template_is_disabled_while_the_template_fails_the_check(self):
        save_as = self.page.locator('#saveAsTemplate')
        self.assertTrue(save_as.is_enabled())
        for body in ['Hello {{#if station}}', '   ']:
            with self.subTest(body=body):
                self.page.locator('#templateBody').fill(body)
                self.assertTrue(save_as.is_disabled())
                self.page.locator('#templateBody').fill('Hello from {{station}}.')
                self.assertTrue(save_as.is_enabled())
        self.page.locator('#templateBody').fill('Hello {{#if station}}')
        self.page.locator('#discardTemplateEdits').click()
        self.assertTrue(save_as.is_enabled())

    def test_cancelling_the_name_or_entering_an_empty_one_saves_nothing(self):
        self.page.locator('#templateBody').fill('Hello from {{station}}.')
        dialogs = self.answer_dialogs(None, '   ')
        nothing_saved = lambda: json.loads(self.storage(self.page).get(STORAGE_KEY, '{}')).get('ownTemplates', [])
        for status in ['', 'Enter a template name.']:
            with self.subTest(status=status):
                self.page.locator('#saveAsTemplate').click()
                self.assertEqual(self.page.locator('#templateStatus').inner_text(), status)
                self.assertEqual(nothing_saved(), [])
                self.assertEqual(self.own_menu_names(), [])
                self.assertEqual(self.page.locator('#type').input_value(), 'custom')
        self.assertEqual(dialogs, [('prompt', 'Template name:')] * 2)

    def test_template_names_are_trimmed_limited_to_80_characters_and_may_equal_a_built_in_issue_type_label(self):
        first_label = self.page.evaluate('Object.values(FLEX_CLAIMER_DATA.templates)[0].label')
        longest, too_long = 'a' * 80, 'b' * 81
        dialogs = self.answer_dialogs('  Late arrival  ', longest, too_long, too_long, first_label)
        for _ in range(2):
            self.choose('custom')
            self.page.locator('#saveAsTemplate').click()
        self.assertEqual([own['name'] for own in self.stored_own_templates()], ['Late arrival', longest])
        self.assertEqual(self.own_menu_names(), [longest, 'Late arrival'])
        statuses = {'en': 'The template name can be at most 80 characters long.', 'ru': 'Название шаблона может быть не длиннее 80 символов.'}
        for language, status in statuses.items():
            with self.subTest(language=language):
                self.page.locator('#language').select_option(language)
                self.choose('custom')
                self.page.locator('#saveAsTemplate').click()
                self.assertEqual(self.page.locator('#templateStatus').inner_text(), status)
                self.assertEqual(len(self.stored_own_templates()), 2)
                self.assertEqual(self.page.locator('#type').input_value(), 'custom')
        self.page.locator('#language').select_option('en')
        self.page.locator('#saveAsTemplate').click()
        self.assertEqual([own['name'] for own in self.stored_own_templates()], ['Late arrival', longest, first_label])
        self.assertEqual([dialog_type for dialog_type, _ in dialogs], ['prompt'] * 5)

    def test_a_name_of_an_existing_own_template_ignoring_case_asks_to_replace_it_in_place(self):
        existing = self.own_template(1, 'Late arrival', 'Old subject', 'Old body')
        self.seed_own_templates(existing, self.own_template(2, 'Other'))
        key = self.page.locator('#type').input_value()
        builtin = self.page.evaluate('key => FLEX_CLAIMER_DATA.templates[key]', key)
        dialogs = self.answer_dialogs('LATE ARRIVAL', None, ' late Arrival ', '', 'Late arrival', '')
        self.page.locator('#templateSubject').fill('New subject')
        self.page.locator('#templateBody').fill('New body')
        self.page.locator('#saveAsTemplate').click()
        question = ('confirm', 'An own template named “Late arrival” already exists. Replace it?')
        self.assertEqual(dialogs, [('prompt', 'Template name:'), question])
        self.assertEqual(self.stored_own_templates(), [existing, self.own_template(2, 'Other')])
        self.assertEqual(self.own_menu_names(), ['Late arrival', 'Other'])
        self.assertEqual(self.page.locator('#templateStatus').inner_text(), '')
        self.assertEqual(self.page.locator('#type').input_value(), key)
        self.page.locator('#saveAsTemplate').click()
        self.assertEqual(dialogs[2:], [('prompt', 'Template name:'), question])
        self.assertEqual(self.stored_own_templates(), [{**existing, 'name': 'late Arrival', 'subject': 'New subject', 'body': 'New body',
                                                        'base': {'key': key, 'subject': builtin['subject'], 'body': builtin['body']}},
                                                       self.own_template(2, 'Other')])
        self.assertEqual(self.own_menu_names(), ['late Arrival', 'Other'])
        self.assertEqual(self.page.locator('#type').input_value(), f'own:{1:016x}')
        self.assertEqual(self.page.locator('#typeButtonText').inner_text(), 'late Arrival')
        self.assertEqual(self.page.locator('#templateStatus').inner_text(), 'Template saved in this browser.')
        # Replacing the selected own template from itself keeps its own base, as Save does.
        self.page.locator('#saveAsTemplate').click()
        self.assertEqual(self.stored_own_templates()[0], {**existing, 'subject': 'New subject', 'body': 'New body',
                                                          'base': {'key': key, 'subject': builtin['subject'], 'body': builtin['body']}})

    def test_the_replace_question_of_save_as_names_the_templates_based_on_the_replaced_one_in_menu_order(self):
        other = self.own_template(1, 'Other')
        self.seed_own_templates(other, self.based_on_own(2, 'Zulu $&', other), self.based_on_own(3, 'Alpha', other), self.own_template(4, 'Unrelated'))
        dialogs = self.answer_dialogs('other', None)
        self.page.locator('#saveAsTemplate').click()
        self.assertEqual(dialogs, [('prompt', 'Template name:'), ('confirm', 'An own template named “Other” already exists. Replace it?\n'
                                                                              'It is the base template of: Alpha, Zulu $&. They will follow the new text.')])

    def test_the_replace_question_of_save_as_has_no_dependents_line_when_nothing_is_based_on_the_replaced_template(self):
        self.seed_own_templates(self.own_template(1, 'Other'), self.own_template(2, 'Unrelated'))
        dialogs = self.answer_dialogs('other', None)
        self.page.locator('#saveAsTemplate').click()
        self.assertEqual(dialogs, [('prompt', 'Template name:'), ('confirm', 'An own template named “Other” already exists. Replace it?')])

    def test_own_templates_survive_a_reload_without_the_share_link(self):
        self.answer_dialogs('Late arrival')
        self.page.locator('#templateSubject').fill('Station {{station}}')
        self.page.locator('#templateBody').fill('Hello from {{station}}.')
        self.page.locator('#saveAsTemplate').click()
        [saved] = self.stored_own_templates()
        self.open_link(self.page, URL)
        self.assertEqual(self.own_menu_names(), ['Late arrival'])
        self.choose(f'own:{saved["id"]}')
        self.assertEqual(self.page.locator('#typeButtonText').inner_text(), 'Late arrival')
        self.assertEqual(self.editor_text(), ('Station {{station}}', 'Hello from {{station}}.'))

    def test_without_browser_storage_saved_own_templates_work_for_this_page_only(self):
        self.page.add_init_script("Storage.prototype.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); };")
        self.page.reload()
        self.open_editor()
        page_only = 'Template saved for this page only. Browser storage is unavailable, so it works only until the page is closed.'
        self.answer_dialogs('Late arrival')
        self.page.locator('#templateBody').fill('Hello from {{station}}.')
        self.page.locator('#saveAsTemplate').click()
        self.assertEqual(self.own_menu_names(), ['Late arrival'])
        self.assertEqual(self.page.locator('#typeButtonText').inner_text(), 'Late arrival')
        self.assertEqual(self.page.locator('#templateStatus').inner_text(), page_only)
        key = self.page.locator('#type').input_value()
        self.page.locator('#templateBody').fill('Changed body')
        self.page.locator('#saveOwnTemplate').click()
        self.assertEqual(self.page.locator('#templateStatus').inner_text(), page_only)
        self.choose('custom')
        self.choose(key)
        self.assertEqual(self.editor_text()[1], 'Changed body')
        self.assertNotIn(STORAGE_KEY, self.storage(self.page))
        self.page.locator('#language').select_option('ru')
        self.page.locator('#saveOwnTemplate').click()
        self.assertEqual(self.page.locator('#templateStatus').inner_text(),
                         'Шаблон сохранён только для этой страницы. Браузер не разрешил сохранение, поэтому шаблон работает, пока страница открыта.')

    def editor_text(self):
        """The subject and body of the template editor."""
        return self.page.locator('#templateSubject').input_value(), self.page.locator('#templateBody').input_value()

    def test_save_on_an_own_template_overwrites_its_text_without_a_dialog_and_the_text_survives_a_reload(self):
        builtin = self.page.evaluate('FLEX_CLAIMER_DATA.templates.custom')
        base = {'key': 'custom', 'subject': builtin['subject'], 'body': builtin['body']}
        self.seed_own_templates({**self.own_template(1, 'Late arrival'), 'base': base})
        key = f'own:{1:016x}'
        self.choose(key)
        dialogs = self.answer_dialogs()
        self.page.locator('#templateSubject').fill('  Station {{station}} ')
        self.page.locator('#templateBody').fill('Hello from {{station}}.\n')
        self.page.locator('#body').fill('My manual draft')
        self.page.locator('#saveOwnTemplate').click()
        self.assertEqual(dialogs, [])
        self.assertEqual(self.stored_own_templates(), [{'id': f'{1:016x}', 'name': 'Late arrival', 'subject': 'Station {{station}}',
                                                        'body': 'Hello from {{station}}.', 'base': base}])
        self.assertEqual(self.page.locator('#type').input_value(), key)
        self.assertEqual(self.page.locator('#typeButtonText').inner_text(), 'Late arrival')
        self.assertEqual(self.editor_text(), ('Station {{station}}', 'Hello from {{station}}.'))
        self.assertEqual(self.page.locator('#templateStatus').inner_text(), 'Template saved in this browser.')
        self.assertEqual(self.page.locator('#body').input_value(), 'My manual draft')
        self.open_link(self.page, URL)
        self.choose(key)
        self.assertEqual(self.editor_text(), ('Station {{station}}', 'Hello from {{station}}.'))

    def test_save_as_a_separate_template_on_an_own_template_makes_a_new_one_based_on_its_stored_text_and_selects_it(self):
        source = self.own_template(1, 'Late arrival', 'Stored subject', 'Stored body')
        self.seed_own_templates(source)
        self.choose(f'own:{1:016x}')
        self.answer_dialogs('Late arrival, station')
        self.page.locator('#templateSubject').fill('  Station {{station}} ')
        self.page.locator('#templateBody').fill('Hello from {{station}}.\n')
        self.page.locator('#saveAsTemplate').click()
        stored = self.stored_own_templates()
        self.assertEqual(stored[0], source)
        [made] = stored[1:]
        self.assertEqual(made, {'id': made['id'], 'name': 'Late arrival, station', 'subject': 'Station {{station}}', 'body': 'Hello from {{station}}.',
                                'base': {'id': source['id'], 'subject': 'Stored subject', 'body': 'Stored body'}})
        self.assertNotEqual(made['id'], source['id'])
        self.assertEqual(self.page.locator('#type').input_value(), f'own:{made["id"]}')
        self.assertEqual(self.page.locator('#typeButtonText').inner_text(), 'Late arrival, station')
        self.choose(f'own:{1:016x}')
        self.assertEqual(self.editor_text(), ('Stored subject', 'Stored body'))

    def test_save_is_shown_only_for_an_own_template_and_disabled_while_the_template_fails_the_check(self):
        self.seed_own_templates(self.own_template(1, 'Late arrival'))
        self.open_editor()
        save = self.page.locator('#saveOwnTemplate')
        self.assertTrue(save.is_hidden())
        self.choose(f'own:{1:016x}')
        self.assertTrue(save.is_visible())
        self.assertTrue(save.is_enabled())
        for body in ['Hello {{#if station}}', '   ']:
            with self.subTest(body=body):
                self.page.locator('#templateBody').fill(body)
                self.assertTrue(save.is_disabled())
                self.page.locator('#templateBody').fill('Hello from {{station}}.')
                self.assertTrue(save.is_enabled())
        self.page.locator('#templateBody').fill('Hello {{#if station}}')
        self.page.locator('#discardTemplateEdits').click()
        self.assertTrue(save.is_enabled())
        self.choose('custom')
        self.assertTrue(save.is_hidden())

    def test_rename_is_shown_only_for_an_own_template_in_either_language(self):
        self.seed_own_templates(self.own_template(1, 'Late arrival'))
        self.open_editor()
        rename = self.page.locator('#renameOwnTemplate')
        for language, label in [('en', 'Rename'), ('ru', 'Переименовать')]:
            with self.subTest(language=language):
                self.page.locator('#language').select_option(language)
                self.choose('custom')
                self.assertTrue(rename.is_hidden())
                self.choose('accountPause')
                self.assertTrue(rename.is_hidden())
                self.choose(f'own:{1:016x}')
                self.assertEqual(rename.inner_text(), label)
                self.assertTrue(rename.is_visible())
        self.choose('custom')
        self.open_link(self.page, self.make_link({'template': {'key': 'custom', 'subject': 'Link subject', 'body': 'Link body'}}))
        self.open_editor()
        self.assertTrue(rename.is_hidden())

    def test_rename_stores_the_new_trimmed_name_keeping_id_text_and_base_resorts_the_menu_and_survives_a_reload(self):
        paused = self.based_on_builtin(1, 'Alpha', 'accountPause', 'Old subject', 'Old body')
        self.seed_own_templates(paused, self.own_template(2, 'Zulu'))
        key = f'own:{1:016x}'
        self.choose(key)
        dialogs = self.answer_dialogs('  Zzz ')
        self.page.locator('#renameOwnTemplate').click()
        self.assertEqual(dialogs, [('prompt', 'Template name:')])
        self.assertEqual(self.stored_own_templates(), [{**paused, 'name': 'Zzz'}, self.own_template(2, 'Zulu')])
        self.assertEqual(self.own_menu_names(), ['Zulu', 'Zzz'])
        self.assertEqual(self.page.locator('#type').input_value(), key)
        self.assertEqual(self.page.locator('#typeButtonText').inner_text(), 'Zzz')
        own_group = self.page.locator('#typeMenuList > li > .menu-group').last.locator('xpath=following-sibling::ul')
        self.assertEqual(own_group.locator(f'[data-key="{key}"]').get_attribute('aria-checked'), 'true')
        self.assertEqual(self.page.locator('#templateStatus').inner_text(), 'Template saved in this browser.')
        self.open_link(self.page, URL)
        self.assertEqual(self.own_menu_names(), ['Zulu', 'Zzz'])
        self.choose(key)
        self.assertEqual(self.page.locator('#typeButtonText').inner_text(), 'Zzz')
        self.assertEqual(self.editor_text(), ('Old subject', 'Old body'))

    def test_the_rename_prompt_is_prefilled_with_the_current_name(self):
        self.seed_own_templates(self.own_template(1, 'Pay $& more'))
        self.choose(f'own:{1:016x}')
        defaults = self.record_prompt_defaults(accept=False)
        self.page.locator('#renameOwnTemplate').click()
        self.assertEqual(defaults, [('prompt', 'Template name:', 'Pay $& more')])

    def test_cancelling_the_rename_or_entering_an_empty_or_too_long_name_changes_nothing(self):
        stored = self.own_template(1, 'Late arrival')
        self.seed_own_templates(stored)
        key = f'own:{1:016x}'
        self.choose(key)
        dialogs = self.answer_dialogs(None, '   ', 'b' * 81, 'b' * 81)
        statuses = ['', 'Enter a template name.', 'The template name can be at most 80 characters long.', 'Название шаблона может быть не длиннее 80 символов.']
        for number, status in enumerate(statuses):
            with self.subTest(status=status):
                if number == 3:
                    self.page.locator('#language').select_option('ru')
                self.page.locator('#renameOwnTemplate').click()
                self.assertEqual(self.page.locator('#templateStatus').inner_text(), status)
                self.assertEqual(self.stored_own_templates() if STORAGE_KEY in self.storage(self.page) else [stored], [stored])
                self.assertEqual(self.own_menu_names(), ['Late arrival'])
                self.assertEqual(self.page.locator('#typeButtonText').inner_text(), 'Late arrival')
                self.assertEqual(self.page.locator('#type').input_value(), key)
        self.assertEqual([dialog_type for dialog_type, _ in dialogs], ['prompt'] * 4)

    def test_renaming_a_template_to_its_own_name_in_another_case_is_no_clash(self):
        self.seed_own_templates(self.own_template(1, 'Late arrival'), self.own_template(2, 'Other'))
        self.choose(f'own:{1:016x}')
        dialogs = self.answer_dialogs('LATE ARRIVAL')
        self.page.locator('#renameOwnTemplate').click()
        self.assertEqual(dialogs, [('prompt', 'Template name:')])
        self.assertEqual(self.stored_own_templates(), [self.own_template(1, 'LATE ARRIVAL'), self.own_template(2, 'Other')])
        self.assertEqual(self.own_menu_names(), ['LATE ARRIVAL', 'Other'])
        self.assertEqual(self.page.locator('#typeButtonText').inner_text(), 'LATE ARRIVAL')

    def test_declining_to_replace_the_template_a_rename_clashes_with_changes_nothing(self):
        stored = [self.own_template(1, 'Late arrival'), self.own_template(2, 'Other')]
        self.seed_own_templates(*stored)
        key = f'own:{1:016x}'
        self.choose(key)
        dialogs = self.answer_dialogs(' other ', None)
        self.page.locator('#renameOwnTemplate').click()
        self.assertEqual(dialogs, [('prompt', 'Template name:'), ('confirm', 'An own template named “Other” already exists. Replace it?')])
        self.assertEqual(self.stored_own_templates(), stored)
        self.assertEqual(self.own_menu_names(), ['Late arrival', 'Other'])
        self.assertEqual(self.page.locator('#typeButtonText').inner_text(), 'Late arrival')
        self.assertEqual(self.page.locator('#type').input_value(), key)
        self.assertEqual(self.page.locator('#templateStatus').inner_text(), '')

    def test_replacing_the_template_a_rename_clashes_with_removes_it_and_the_templates_based_on_it_follow_the_renamed_template(self):
        other = self.own_template(2, 'Other', 'Other subject', 'Other body')
        mine = {**self.based_on_own(1, 'Mine', other), 'subject': 'Mine subject', 'body': 'Mine body'}
        third = self.based_on_own(3, 'Third', other)
        fourth = self.based_on_own(4, 'Fourth', mine)
        self.seed_own_templates(mine, other, third, fourth)
        key = f'own:{1:016x}'
        self.choose(key)
        self.open_editor()
        self.assertEqual(self.base_line(), 'Made from: Other')
        dialogs = self.answer_dialogs(' other ', '')
        self.page.locator('#renameOwnTemplate').click()
        self.assertEqual(dialogs, [('prompt', 'Template name:'), ('confirm', 'An own template named “Other” already exists. Replace it?\n'
                                                                              'It is the base template of: Third. They will follow the new text.')])
        unbased = {name: value for name, value in mine.items() if name != 'base'}
        self.assertEqual(self.stored_own_templates(), [{**unbased, 'name': 'other'}, {**third, 'base': {**third['base'], 'id': mine['id']}}, fourth])
        self.assertEqual(self.own_menu_names(), ['Fourth', 'other', 'Third'])
        self.assertEqual(self.page.locator('#type').input_value(), key)
        self.assertEqual(self.page.locator('#typeButtonText').inner_text(), 'other')
        self.assertEqual(self.editor_text(), ('Mine subject', 'Mine body'))
        self.assertIsNone(self.base_line())
        self.assertEqual(self.page.locator('#templateStatus').inner_text(), 'Template saved in this browser.')
        self.choose(f'own:{3:016x}')
        self.assertEqual(self.base_line(), 'Made from: other')
        self.assertIsNotNone(self.base_note())
        self.choose(f'own:{4:016x}')
        self.assertEqual(self.base_line(), 'Made from: other')

    def test_the_replace_question_of_a_rename_names_no_dependents_when_the_only_one_is_the_renamed_template(self):
        other = self.own_template(2, 'Other')
        self.seed_own_templates(self.based_on_own(1, 'Mine', other), other)
        self.choose(f'own:{1:016x}')
        dialogs = self.answer_dialogs('Other', None)
        self.page.locator('#renameOwnTemplate').click()
        self.assertEqual(dialogs, [('prompt', 'Template name:'), ('confirm', 'An own template named “Other” already exists. Replace it?')])

    def test_renaming_keeps_unsaved_editor_edits_and_manual_email_edits(self):
        stored = self.own_template(1, 'Late arrival', 'Stored subject', 'Stored body')
        self.seed_own_templates(stored)
        self.choose(f'own:{1:016x}')
        self.open_editor()
        self.page.locator('#templateSubject').fill('Edited subject {{station}}')
        self.page.locator('#templateBody').fill('Edited body {{station}}')
        self.page.locator('#station').fill('DAX5')
        self.page.locator('#body').fill('My manual draft')
        self.answer_dialogs('Renamed')
        self.page.locator('#renameOwnTemplate').click()
        self.assertEqual(self.stored_own_templates(), [{**stored, 'name': 'Renamed'}])
        self.assertEqual(self.editor_text(), ('Edited subject {{station}}', 'Edited body {{station}}'))
        self.assertEqual(self.page.locator('#station').input_value(), 'DAX5')
        self.assertEqual((self.page.locator('#subject').input_value(), self.page.locator('#body').input_value()), ('Edited subject DAX5', 'My manual draft'))
        self.assertFalse(self.page.locator('#pendingNotice').is_visible())
        self.assertEqual(self.page.locator('#draftBadge').inner_text(), 'Edited by you')

    def test_renaming_works_while_the_template_text_fails_the_check(self):
        stored = self.own_template(1, 'Late arrival')
        self.seed_own_templates(stored)
        self.choose(f'own:{1:016x}')
        self.page.locator('#templateBody').fill('Hello {{#if station}}')
        self.assertTrue(self.page.locator('#saveOwnTemplate').is_disabled())
        rename = self.page.locator('#renameOwnTemplate')
        self.assertTrue(rename.is_enabled())
        self.answer_dialogs('Renamed')
        rename.click()
        self.assertEqual(self.stored_own_templates(), [{**stored, 'name': 'Renamed'}])
        self.assertEqual(self.page.locator('#typeButtonText').inner_text(), 'Renamed')
        self.assertEqual(self.page.locator('#templateBody').input_value(), 'Hello {{#if station}}')
        self.assertTrue(self.page.locator('#saveOwnTemplate').is_disabled())
        self.assertTrue(self.page.locator('#saveAsTemplate').is_disabled())
        self.assertTrue(rename.is_enabled())

    def test_delete_template_is_shown_only_for_an_own_template_in_either_language(self):
        self.seed_own_templates(self.own_template(1, 'Late arrival'))
        self.open_editor()
        delete = self.page.locator('#deleteOwnTemplate')
        for language, label in [('en', 'Delete template'), ('ru', 'Удалить шаблон')]:
            with self.subTest(language=language):
                self.page.locator('#language').select_option(language)
                self.choose('custom')
                self.assertTrue(delete.is_hidden())
                self.choose('accountPause')
                self.assertTrue(delete.is_hidden())
                self.choose(f'own:{1:016x}')
                self.assertEqual(delete.inner_text(), label)
                self.assertTrue(delete.is_visible())
        self.choose('custom')
        self.open_link(self.page, self.make_link({'template': {'key': 'custom', 'subject': 'Link subject', 'body': 'Link body'}}))
        self.open_editor()
        self.assertTrue(delete.is_hidden())

    def test_delete_asks_for_confirmation_naming_the_template_without_a_dependents_line_when_none_is_based_on_it(self):
        self.seed_own_templates(self.own_template(1, 'Pay $& more'), self.own_template(2, 'Other'))
        self.choose(f'own:{1:016x}')
        dialogs = self.answer_dialogs(None, None)
        self.page.locator('#deleteOwnTemplate').click()
        self.page.locator('#language').select_option('ru')
        self.page.locator('#deleteOwnTemplate').click()
        self.assertEqual(dialogs, [('confirm', 'Delete the own template “Pay $& more”?'), ('confirm', 'Удалить свой шаблон «Pay $& more»?')])

    def test_the_delete_confirmation_lists_the_templates_based_on_it_in_menu_order_on_a_new_line(self):
        base = self.own_template(1, 'Base', 'Base subject', 'Base body')
        self.seed_own_templates(base, self.based_on_own(2, 'zeta', base), self.based_on_own(3, 'Alpha $&', base), self.based_on_builtin(4, 'Beta', 'accountPause'))
        self.choose(f'own:{1:016x}')
        dialogs = self.answer_dialogs(None, None)
        self.page.locator('#deleteOwnTemplate').click()
        self.page.locator('#language').select_option('ru')
        self.page.locator('#deleteOwnTemplate').click()
        self.assertEqual(dialogs, [('confirm', 'Delete the own template “Base”?\nIt is the base template of: Alpha $&, zeta. They keep their text but lose the link to it.'),
                                   ('confirm', 'Удалить свой шаблон «Base»?\nОн базовый для: Alpha $&, zeta. Они сохранят свой текст, но потеряют связь с ним.')])

    def test_deleting_an_unbased_own_template_removes_it_from_storage_and_the_menu_selects_the_first_issue_type_and_survives_a_reload(self):
        kept = self.own_template(2, 'Kept')
        self.seed_own_templates(self.own_template(1, 'Late arrival'), kept)
        self.open_link(self.page, URL)
        first = self.page.locator('#type').input_value()
        self.assertNotEqual(first, 'custom')
        self.choose(f'own:{1:016x}')
        self.open_editor()
        self.answer_dialogs('')
        self.page.locator('#deleteOwnTemplate').click()
        self.assertEqual(self.stored_own_templates(), [kept])
        self.assertEqual(self.own_menu_names(), ['Kept'])
        self.assertEqual(self.page.locator('#type').input_value(), first)
        self.assertEqual(self.page.locator('#typeButtonText').inner_text(), self.page.evaluate('key => FLEX_CLAIMER_DATA.templates[key].label', first))
        self.assertTrue(self.page.locator('#deleteOwnTemplate').is_hidden())
        self.open_link(self.page, URL)
        self.assertEqual(self.own_menu_names(), ['Kept'])

    def test_cancelling_the_delete_confirmation_changes_nothing(self):
        stored = [self.own_template(1, 'Late arrival', 'Stored subject', 'Stored body'), self.own_template(2, 'Other')]
        self.seed_own_templates(*stored)
        key = f'own:{1:016x}'
        self.choose(key)
        self.open_editor()
        self.page.locator('#templateBody').fill('Edited body')
        self.answer_dialogs(None)
        self.page.locator('#deleteOwnTemplate').click()
        self.assertEqual(self.stored_own_templates() if STORAGE_KEY in self.storage(self.page) else stored, stored)
        self.assertEqual(self.own_menu_names(), ['Late arrival', 'Other'])
        self.assertEqual(self.page.locator('#type').input_value(), key)
        self.assertEqual(self.editor_text(), ('Stored subject', 'Edited body'))
        self.assertEqual(self.page.locator('#templateStatus').inner_text(), '')

    def test_after_deleting_a_template_based_on_a_built_in_one_that_issue_type_is_selected(self):
        self.seed_own_templates(self.based_on_builtin(1, 'Customised', 'custom'))
        self.choose(f'own:{1:016x}')
        self.answer_dialogs('')
        self.open_editor()
        self.page.locator('#deleteOwnTemplate').click()
        builtin = self.page.evaluate('FLEX_CLAIMER_DATA.templates.custom')
        self.assertEqual(self.own_menu_names(), [])
        self.assertEqual(self.page.locator('#type').input_value(), 'custom')
        self.assertEqual(self.page.locator('#typeButtonText').inner_text(), builtin['label'])
        self.assertEqual(self.editor_text(), (builtin['subject'], builtin['body']))

    def test_after_deleting_a_template_based_on_an_own_one_that_template_is_selected_with_its_text(self):
        base = self.own_template(1, 'Base', 'Base subject', 'Base body')
        self.seed_own_templates(base, self.based_on_own(2, 'Child', base))
        self.choose(f'own:{2:016x}')
        self.answer_dialogs('')
        self.open_editor()
        self.page.locator('#deleteOwnTemplate').click()
        self.assertEqual(self.own_menu_names(), ['Base'])
        self.assertEqual(self.page.locator('#type').input_value(), f'own:{1:016x}')
        self.assertEqual(self.page.locator('#typeButtonText').inner_text(), 'Base')
        self.assertEqual(self.editor_text(), ('Base subject', 'Base body'))

    def test_after_deleting_a_template_whose_base_was_dropped_on_load_the_first_issue_type_is_selected(self):
        # Loading drops a base that names a removed issue type or a missing own template, and deleting or replacing
        # an own template unlinks or re-points the templates based on it, so a base can only be gone by the time of a
        # deletion when it was dropped on load: this is the path to the first issue type for a template once based.
        removed_type = {**self.own_template(1, 'Removed type'), 'base': {'key': 'removedIssueType', 'subject': 'Old subject', 'body': 'Old body'}}
        missing_own = {**self.own_template(2, 'Missing own'), 'base': {'id': f'{9:016x}', 'subject': 'Old subject', 'body': 'Old body'}}
        self.seed_own_templates(removed_type, missing_own)
        self.open_link(self.page, URL)
        first = self.page.locator('#type').input_value()
        self.open_editor()
        self.answer_dialogs('', '')
        for number in [1, 2]:
            with self.subTest(number=number):
                self.choose(f'own:{number:016x}')
                self.page.locator('#deleteOwnTemplate').click()
                self.assertEqual(self.page.locator('#type').input_value(), first)

    def test_the_templates_based_on_a_deleted_one_keep_their_text_and_lose_the_link_to_it(self):
        base = self.own_template(1, 'Base', 'Base subject', 'Base body')
        child = {**self.based_on_own(2, 'Child', base), 'subject': 'Child subject', 'body': 'Child body'}
        other = self.based_on_builtin(3, 'Other', 'accountPause')
        self.seed_own_templates(base, child, other)
        self.choose(f'own:{1:016x}')
        self.answer_dialogs('')
        self.open_editor()
        self.page.locator('#deleteOwnTemplate').click()
        unbased = {name: value for name, value in child.items() if name != 'base'}
        self.assertEqual(self.stored_own_templates(), [unbased, other])
        self.choose(f'own:{2:016x}')
        self.assertEqual(self.editor_text(), ('Child subject', 'Child body'))
        self.assertIsNone(self.base_line())
        self.assertIsNone(self.base_note())
        self.choose(f'own:{3:016x}')
        self.assertEqual(self.base_line(), 'Made from: ' + self.page.evaluate('FLEX_CLAIMER_DATA.templates.accountPause.label'))

    def test_after_deleting_a_template_manual_email_edits_are_kept_with_the_update_from_template_notice(self):
        self.seed_own_templates(self.own_template(1, 'Late arrival'))
        self.choose(f'own:{1:016x}')
        self.page.locator('#body').fill('My manual draft')
        self.assertFalse(self.page.locator('#pendingNotice').is_visible())
        self.answer_dialogs('')
        self.open_editor()
        self.page.locator('#deleteOwnTemplate').click()
        self.assertEqual(self.page.locator('#body').input_value(), 'My manual draft')
        self.assertEqual(self.page.locator('#draftBadge').inner_text(), 'Edited by you')
        self.assertTrue(self.page.locator('#pendingNotice').is_visible())
        self.page.locator('#regenerate').click()
        self.assertNotEqual(self.page.locator('#body').input_value(), 'My manual draft')
        self.assertFalse(self.page.locator('#pendingNotice').is_visible())

    def test_deleting_a_template_shows_no_status_in_either_language(self):
        self.seed_own_templates(self.own_template(1, 'Late arrival'))
        self.choose(f'own:{1:016x}')
        self.answer_dialogs('')
        self.open_editor()
        self.page.locator('#deleteOwnTemplate').click()
        self.assertEqual(self.own_menu_names(), [])
        status = self.page.locator('#templateStatus')
        self.assertEqual(status.inner_text(), '')
        self.page.locator('#language').select_option('ru')
        self.assertEqual(status.inner_text(), '')

    def test_without_browser_storage_a_deleted_template_is_gone_for_this_page_only_and_comes_back_when_it_is_reopened(self):
        self.seed_own_templates(self.own_template(1, 'Late arrival'))
        self.page.add_init_script("Storage.prototype.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); };")
        self.page.reload()
        self.choose(f'own:{1:016x}')
        self.answer_dialogs('')
        self.open_editor()
        self.page.locator('#deleteOwnTemplate').click()
        self.assertEqual(self.own_menu_names(), [])
        status = self.page.locator('#templateStatus')
        self.assertEqual(status.inner_text(), 'Template deleted for this page only. Browser storage is unavailable, so it comes back when the page is reopened.')
        self.page.locator('#language').select_option('ru')
        self.assertEqual(status.inner_text(), 'Шаблон удалён только для этой страницы. Браузер не разрешил сохранение, поэтому шаблон вернётся, когда страница откроется снова.')
        self.open_link(self.page, URL)
        self.assertEqual(self.own_menu_names(), ['Late arrival'])

    def test_deleting_works_while_the_template_text_fails_the_check(self):
        self.seed_own_templates(self.own_template(1, 'Late arrival'))
        self.choose(f'own:{1:016x}')
        self.open_editor()
        self.page.locator('#templateBody').fill('Hello {{#if station}}')
        self.assertTrue(self.page.locator('#saveOwnTemplate').is_disabled())
        delete = self.page.locator('#deleteOwnTemplate')
        self.assertTrue(delete.is_enabled())
        self.answer_dialogs('')
        delete.click()
        self.assertEqual(self.stored_own_templates(), [])
        self.assertEqual(self.own_menu_names(), [])

    def test_save_as_a_separate_template_on_a_link_template_is_based_on_the_shipped_text_of_its_issue_type(self):
        builtin = self.page.evaluate('FLEX_CLAIMER_DATA.templates.custom')
        self.open_link(self.page, self.make_link({'template': {'key': 'custom', 'subject': 'Link subject', 'body': 'Link body'}}))
        expect(self.page.locator('#templateSubject')).to_have_value('Link subject')
        self.answer_dialogs('From the link')
        self.open_editor()
        self.page.locator('#saveAsTemplate').click()
        [made] = self.stored_own_templates()
        self.assertEqual(made, {'id': made['id'], 'name': 'From the link', 'subject': 'Link subject', 'body': 'Link body',
                                'base': {'key': 'custom', 'subject': builtin['subject'], 'body': builtin['body']}})

    def named_link(self, name='Gate code', subject='Gate {{station}}', body='Shared body {{date}}', id=None):
        """A share link that carries an own template of the sender under name, and its id when one is given."""
        return self.make_link({'template': {'key': 'custom', 'name': name, **({} if id is None else {'id': id}),
                                            'subject': subject, 'body': body}})

    def test_a_share_link_of_an_own_template_carries_its_name_and_working_text_and_no_base(self):
        builtin = self.page.evaluate('FLEX_CLAIMER_DATA.templates.custom')
        base = {'key': 'custom', 'subject': builtin['subject'], 'body': builtin['body']}
        self.seed_own_templates({**self.own_template(1, 'Late arrival', 'Late {{station}}', 'Stored body'), 'base': base})
        self.choose(f'own:{1:016x}')
        self.open_editor()
        self.page.locator('#templateBody').fill('Edited body')
        expected = {'key': 'custom', 'name': 'Late arrival', 'id': f'{1:016x}', 'subject': 'Late {{station}}', 'body': 'Edited body'}
        decoded = self.address_link(self.page, lambda decoded: decoded['state'].get('template') == expected)
        self.assertEqual(decoded['state']['template'], expected)

        fresh = self.new_page()
        fresh.goto(self.page.evaluate('location.href'))
        expect(fresh.locator('#typeButtonText')).to_have_text('Late arrival')
        self.assertEqual(fresh.locator('#type').input_value(), 'own:link')
        self.assertEqual(fresh.locator('#templateBody').input_value(), 'Edited body')

    def test_a_link_with_an_own_template_opens_under_its_name_at_the_end_of_my_templates_without_changing_storage(self):
        page = self.new_page({'ownTemplates': [self.own_template(1, 'Zulu'), self.own_template(2, 'alpha')]})
        before = self.storage(page)
        self.open_link(page, self.named_link())
        expect(page.locator('#typeButtonText')).to_have_text('Gate code')
        self.assertEqual(page.locator('#type').input_value(), 'own:link')
        self.assertEqual(page.locator('#typeHint').inner_text(), '')
        self.assertEqual((page.locator('#templateSubject').input_value(), page.locator('#templateBody').input_value()),
                         ('Gate {{station}}', 'Shared body {{date}}'))
        self.assertTrue(page.locator('#body').input_value().startswith('Shared body'))
        for hidden in ['saveOwnTemplate', 'renameOwnTemplate', 'deleteOwnTemplate', 'baseInfo', 'baseNotice']:
            self.assertFalse(page.locator(f'#{hidden}').is_visible(), hidden)
        self.assertFalse(page.locator('#linkNotice').is_visible())
        page.locator('#typeButton').click()
        own_group = page.locator('#typeMenuList > li > .menu-group').last.locator('xpath=following-sibling::ul')
        self.assertEqual([label.strip() for label in own_group.locator('.menu-item').all_text_contents()],
                         ['alpha', 'Zulu', 'Gate code'])
        page.keyboard.press('Escape')
        page.locator('#language').select_option('ru')
        self.assertEqual(page.locator('#typeButtonText').inner_text(), 'Gate code')
        self.assertEqual(json.loads(self.storage(page)[STORAGE_KEY])['ownTemplates'], json.loads(before[STORAGE_KEY])['ownTemplates'])

    def test_a_link_whose_id_names_a_stored_own_template_opens_that_template_with_the_links_text_without_changing_storage(self):
        stored = self.own_template(1, 'Late arrival', 'Stored subject', 'Stored body')
        page = self.new_page({'ownTemplates': [stored, self.own_template(2, 'Zulu')]})
        before = self.storage(page)
        self.open_link(page, self.named_link('Renamed on sender', 'Gate {{station}}', 'Shared body {{date}}', id=stored['id']))
        expect(page.locator('#typeButtonText')).to_have_text('Late arrival')
        self.assertEqual(page.locator('#type').input_value(), f"own:{stored['id']}")
        self.assertEqual(page.locator('[data-key="own:link"]').count(), 0)
        self.open_editor(page)
        for shown in ['saveOwnTemplate', 'renameOwnTemplate', 'deleteOwnTemplate']:
            self.assertTrue(page.locator(f'#{shown}').is_visible(), shown)
        self.assertEqual((page.locator('#templateSubject').input_value(), page.locator('#templateBody').input_value()),
                         ('Gate {{station}}', 'Shared body {{date}}'))
        self.assertTrue(page.locator('#body').input_value().startswith('Shared body'))
        page.locator('#typeButton').click()
        own_group = page.locator('#typeMenuList > li > .menu-group').last.locator('xpath=following-sibling::ul')
        self.assertEqual([label.strip() for label in own_group.locator('.menu-item').all_text_contents()], ['Late arrival', 'Zulu'])
        self.assertEqual(self.storage(page), before)

    def test_save_on_a_link_opened_stored_own_template_stores_the_edit_and_the_editor_and_the_email_show_the_stored_text(self):
        stored = self.own_template(1, 'Late arrival', 'Stored subject', 'Stored body')
        page = self.new_page({'ownTemplates': [stored]})
        self.open_link(page, self.named_link('Renamed on sender', 'Gate {{station}}', 'Shared body {{date}}', id=stored['id']))
        expect(page.locator('#typeButtonText')).to_have_text('Late arrival')
        self.open_editor(page)
        page.locator('#templateBody').fill('Edited body')
        page.locator('#saveOwnTemplate').click()
        self.assertEqual(self.stored_own_templates(page), [{**stored, 'subject': 'Gate {{station}}', 'body': 'Edited body'}])
        self.assertEqual((page.locator('#templateSubject').input_value(), page.locator('#templateBody').input_value()),
                         ('Gate {{station}}', 'Edited body'))
        self.assertTrue(page.locator('#body').input_value().startswith('Edited body'))

    def test_use_base_template_text_on_a_link_opened_stored_own_template_puts_the_base_text_in_the_editor_and_the_email(self):
        builtin = self.page.evaluate('FLEX_CLAIMER_DATA.templates.accountPause')
        stored = self.based_on_builtin(1, 'Paused', 'accountPause', 'Old subject', 'Old body')
        page = self.new_page({'ownTemplates': [stored]})
        self.open_link(page, self.named_link('Renamed on sender', 'Gate {{station}}', 'Shared body {{date}}', id=stored['id']))
        expect(page.locator('#typeButtonText')).to_have_text('Paused')
        self.open_editor(page)
        page.locator('#useBaseText').click()
        self.assertEqual((page.locator('#templateSubject').input_value(), page.locator('#templateBody').input_value()),
                         (builtin['subject'], builtin['body']))
        self.assertTrue(page.locator('#body').input_value().startswith('Hello Amazon Flex Support,'))

    def test_a_link_whose_id_no_stored_own_template_has_opens_under_its_name_and_the_link_the_page_writes_keeps_the_id(self):
        page = self.new_page({'ownTemplates': [self.own_template(1, 'Zulu')]})
        shared_id = f'{2:016x}'
        self.open_link(page, self.named_link(id=shared_id))
        expect(page.locator('#typeButtonText')).to_have_text('Gate code')
        self.assertEqual(page.locator('#type').input_value(), 'own:link')
        expected = {'key': 'custom', 'name': 'Gate code', 'id': shared_id, 'subject': 'Gate {{station}}', 'body': 'Shared body {{date}}'}
        decoded = self.address_link(page, lambda decoded: decoded['state'].get('template') == expected)
        self.assertEqual(decoded['state']['template'], expected)

    def test_a_shared_own_template_comes_back_after_switching_type_and_its_edits_can_be_discarded(self):
        self.open_link(self.page, self.named_link())
        expect(self.page.locator('#typeButtonText')).to_have_text('Gate code')
        self.open_editor()
        self.page.locator('#templateBody').fill('Changed')
        self.page.locator('#discardTemplateEdits').click()
        self.assertEqual(self.editor_text(), ('Gate {{station}}', 'Shared body {{date}}'))
        self.choose('custom')
        self.choose('own:link')
        self.assertEqual(self.editor_text(), ('Gate {{station}}', 'Shared body {{date}}'))
        self.assertEqual(self.page.locator('#typeButtonText').inner_text(), 'Gate code')

    def test_save_as_on_a_shared_own_template_is_prefilled_with_its_name_stores_it_without_a_base_and_drops_the_link_item(self):
        self.open_link(self.page, self.named_link())
        expect(self.page.locator('#typeButtonText')).to_have_text('Gate code')
        prompts = self.record_prompt_defaults(accept=True)
        self.open_editor()
        self.page.locator('#saveAsTemplate').click()
        self.assertEqual(prompts, [('prompt', 'Template name:', 'Gate code')])
        [made] = self.stored_own_templates()
        self.assertEqual(made, {'id': made['id'], 'name': 'Gate code', 'subject': 'Gate {{station}}', 'body': 'Shared body {{date}}'})
        self.assertEqual(self.page.locator('#type').input_value(), f"own:{made['id']}")
        self.assertEqual(self.own_menu_names(), ['Gate code'])
        self.assertEqual(self.page.locator('[data-key="own:link"]').count(), 0)

    def test_save_as_on_a_built_in_template_offers_an_empty_name(self):
        prompts = self.record_prompt_defaults(accept=False)
        self.open_editor()
        self.page.locator('#saveAsTemplate').click()
        self.assertEqual(prompts, [('prompt', 'Template name:', '')])

    def test_new_template_preselects_blank_while_a_shared_own_template_is_selected(self):
        self.open_link(self.page, self.named_link())
        expect(self.page.locator('#typeButtonText')).to_have_text('Gate code')
        self.open_new_template()
        base = self.page.locator('#newTemplateBase')
        self.assertEqual(base.evaluate('el => el.selectedIndex'), 0)
        self.assertEqual(base.locator('option:checked').inner_text(), 'Blank')

    def test_a_link_with_a_damaged_template_name_names_the_template_as_not_restored_and_stores_nothing(self):
        page = self.new_page()
        self.open_link(page, self.make_link({'template': {'key': 'custom', 'name': '  ', 'subject': 'Gate', 'body': 'Body'}}))
        expect(page.locator('#linkNotice')).to_have_text('Some parts of this link could not be restored: template')
        self.assertEqual(page.locator('[data-key="own:link"]').count(), 0)
        self.assertNotIn(STORAGE_KEY, self.storage(page))

    def test_hidden_values_are_preserved_but_excluded_from_the_email(self):
        self.apply_template('{{name}} {{station}}', '{{block}}\n{{details}}')
        self.fields_are(FIELDS)
        values = {'date': '2026-10-01', 'start': '09:00', 'end': '13:00', 'station': 'TEST-STATION',
                  'name': 'Test Driver', 'details': 'Private delivery details'}
        for field, value in values.items():
            self.page.locator(f'#{field}').fill(value)
        self.choose('accountPause')
        self.fields_are(['name'])
        body = self.page.locator('#body').input_value()
        self.assertIn('Test Driver', body)
        for value in ['October 1, 2026', 'TEST-STATION', 'Private delivery details', '9:00 AM', '1:00 PM']:
            self.assertNotIn(value, body)
        for field, value in values.items():
            self.assertEqual(self.page.locator(f'#{field}').input_value(), value)
        self.apply_template('{{name}} {{station}}', '{{block}}\n{{details}}')
        self.fields_are(FIELDS)
        for field, value in values.items():
            self.assertEqual(self.page.locator(f'#{field}').input_value(), value)
        self.assertIn('Private delivery details', self.page.locator('#body').input_value())
        self.assertIn('TEST-STATION', self.page.locator('#subject').input_value())

    def test_switching_templates_updates_fields_with_a_manually_edited_draft(self):
        self.choose('accountPause')
        self.page.locator('#name').fill('Saved Driver')
        self.page.locator('#body').fill('My manual draft')
        self.choose('custom')
        self.fields_are(['date', 'start'], ['date'])
        self.assertEqual(self.page.locator('#body').input_value(), 'My manual draft')
        self.assertTrue(self.page.locator('#pendingNotice').is_visible())
        self.page.locator('#regenerate').click()
        self.assertNotIn('Saved Driver', self.page.locator('#body').input_value())
        self.assertEqual(self.page.locator('#name').input_value(), 'Saved Driver')

    def test_conditions_show_fields_but_template_comments_do_not(self):
        self.apply_template('{{!-- {{block}} --}}Request {{#if station}}station{{/if}}',
                            '{{#unless name}}Anonymous{{else}}{{details}}{{/unless}}')
        self.fields_are(['station', 'name', 'details'])
        self.assertFalse(self.page.locator('#start').locator('xpath=../..').is_visible())

    def test_single_time_field_uses_the_full_row_and_empty_row_is_hidden(self):
        self.apply_template('Request', 'Start: {{start}}')
        self.fields_are(['start'])
        field = self.page.locator('#start').locator('xpath=../..')
        row = field.locator('xpath=..')
        self.assertAlmostEqual(field.bounding_box()['width'], row.bounding_box()['width'], delta=1)
        self.apply_template('Request', 'End: {{end}}')
        self.fields_are(['end'])
        self.apply_template('Request', 'No times needed.')
        self.assertFalse(row.is_visible())

    def test_block_shows_both_times_and_renders_their_values(self):
        self.apply_template('Request for {{date}}', 'Block: {{block}}')
        self.fields_are(['date', 'start', 'end'])
        self.page.locator('#start').fill('21:00')
        self.page.locator('#end').fill('01:00')
        body = self.page.locator('#body').input_value()
        self.assertIn('October 1, 2026, 9:00 PM–1:00 AM (ending the following day)', body)

    def test_russian_mobile_form_hides_unused_labels_and_fits_the_screen(self):
        self.page.set_viewport_size({'width': 375, 'height': 812})
        self.page.locator('#language').select_option('ru')
        self.choose('accountPause')
        self.fields_are(['name'])
        self.assertFalse(self.page.get_by_text('Станция', exact=True).is_visible())
        self.assertEqual(self.page.locator('html').get_attribute('lang'), 'ru')
        self.assertTrue(self.page.evaluate('document.documentElement.scrollWidth <= innerWidth'))


    def mailto(self):
        """Return the last mailto: URL requested by Create email, or None."""
        return self.page.evaluate('window.testMailto || null')

    def test_date_is_optional_or_required_per_template(self):
        self.apply_template('Request for {{date}}', 'Hello support.')
        self.fields_are(['date'])
        self.page.locator('#date').fill('')
        self.page.locator('#createEmail').click()
        self.assertIsNotNone(self.mailto())
        self.assertNotIn('%5Bblock%20date%5D', self.mailto())
        self.apply_template('Request for {{req:date}}', 'Hello support.')
        self.fields_are(['date'], ['date'])
        self.page.evaluate('window.testMailto = null')
        self.page.locator('#createEmail').click()
        self.assertIsNone(self.mailto())
        self.page.locator('#date').fill('2026-10-01')
        self.page.locator('#createEmail').click()
        self.assertIsNotNone(self.mailto())
        self.assertNotIn('req%3A', self.mailto())

    def test_template_without_date_can_create_an_email_and_keeps_the_hidden_date(self):
        self.choose('accountPause')
        self.fields_are(['name'])
        self.assertEqual(self.page.locator('#date').input_value(), '2026-10-01')
        self.page.locator('#createEmail').click()
        self.assertIsNotNone(self.mailto())
        self.assertNotIn('October%201', self.mailto())

    def test_required_block_checks_date_and_both_times(self):
        self.apply_template('Request', 'Block: {{req:block}}')
        self.fields_are(['date', 'start', 'end'], ['date', 'start', 'end'])
        self.page.locator('#date').fill('')
        for field, value in [('date', '2026-10-01'), ('start', '09:00'), ('end', '13:00')]:
            self.page.locator('#createEmail').click()
            self.assertIsNone(self.mailto())
            self.page.locator(f'#{field}').fill(value)
        self.page.locator('#createEmail').click()
        self.assertIsNotNone(self.mailto())
        self.assertIn('9%3A00%20AM', self.mailto())

    def test_each_required_field_rejects_empty_or_whitespace_values(self):
        values = {'date': '2026-10-01', 'start': '09:00', 'end': '13:00',
                  'station': 'TEST1', 'name': 'Test Driver', 'details': 'Delivery details'}
        for field, value in values.items():
            with self.subTest(field=field):
                self.apply_template('Request', 'Hello {{req:' + field + '}}')
                self.fields_are([field], [field])
                self.page.locator(f'#{field}').fill('' if field in ['date', 'start', 'end'] else '   ')
                self.page.evaluate('window.testMailto = null')
                self.page.locator('#createEmail').click()
                self.assertIsNone(self.mailto())
                self.page.locator(f'#{field}').fill(value)
                self.page.locator('#createEmail').click()
                self.assertIsNotNone(self.mailto())

    def test_required_markers_follow_the_language_and_reset_when_template_edits_are_discarded_and_are_not_stored(self):
        self.apply_template('{{date}}', '{{req:station}}')
        self.fields_are(['date', 'station'], ['station'])
        self.page.locator('#language').select_option('ru')
        self.fields_are(['date', 'station'], ['station'])
        self.open_link(self.page, URL)
        self.choose('custom')
        self.fields_are(['date', 'start'], ['date'])
        self.apply_template('{{date}}', '{{req:station}}')
        self.page.locator('#discardTemplateEdits').click()
        self.fields_are(['date', 'start'], ['date'])

    def test_required_interpolation_does_not_duplicate_appended_fields(self):
        self.apply_template('Request', '{{req:station}}\n{{req:name}}\n{{req:details}}')
        self.fields_are(['station', 'name', 'details'], ['station', 'name', 'details'])
        for field, value in [('station', 'TEST1'), ('name', 'Test Driver'), ('details', 'Delivery details')]:
            self.page.locator(f'#{field}').fill(value)
        body = self.page.locator('#body').input_value()
        for value in ['TEST1', 'Test Driver', 'Delivery details']:
            self.assertEqual(body.count(value), 1)

    def test_required_condition_parameter_shows_and_requires_its_field(self):
        self.apply_template('Request', '{{#if req:station}}Known station.{{else}}Unknown station.{{/if}}')
        self.fields_are(['station'], ['station'])
        self.page.locator('#createEmail').click()
        self.assertIsNone(self.mailto())
        self.page.locator('#station').fill('TEST1')
        self.page.locator('#createEmail').click()
        self.assertIsNotNone(self.mailto())

    def test_removing_a_required_marker_clears_the_previous_validation_error(self):
        self.apply_template('Request', 'Hello {{req:station}}')
        self.page.locator('#station').fill('   ')
        self.page.locator('#createEmail').click()
        self.assertIsNone(self.mailto())
        self.apply_template('Request', 'Hello {{station}}')
        self.fields_are(['station'])
        self.page.locator('#createEmail').click()
        self.assertIsNotNone(self.mailto())
        self.page.evaluate('window.testMailto = null')
        self.choose('accountPause')
        self.fields_are(['name'])
        self.page.locator('#createEmail').click()
        self.assertIsNotNone(self.mailto())

    def test_optional_block_without_date_has_no_placeholder_or_leading_comma(self):
        self.apply_template('Request', '{{block}}')
        self.fields_are(['date', 'start', 'end'])
        self.page.locator('#date').fill('')
        self.page.locator('#start').fill('09:00')
        self.assertTrue(self.page.locator('#body').input_value().startswith('9:00 AM'))
        self.page.locator('#end').fill('13:00')
        self.assertTrue(self.page.locator('#body').input_value().startswith('9:00 AM–1:00 PM'))
        self.page.locator('#start').fill('')
        self.assertTrue(self.page.locator('#body').input_value().startswith('(ending at 1:00 PM)'))


    def custom_field(self, name):
        return self.page.locator('#customFields').get_by_label(re.compile(r'^' + re.escape(name) + r'\s+·\s*(?:optional|required|необязательно|обязательно)$'))

    def custom_fields_are(self, expected, required=()):
        self.assertEqual(self.page.locator('#customFields input:visible').count(), len(expected))
        for name in expected:
            with self.subTest(custom_field=name):
                field = self.custom_field(name)
                self.assertEqual(field.count(), 1)
                self.assertTrue(field.is_visible())
                self.assertFalse(field.is_disabled())
                self.assertEqual(field.get_attribute('type'), 'text')
                self.assertEqual(field.evaluate('el => el.required'), name in required)

    def test_custom_variable_creates_one_text_field_as_the_template_is_edited(self):
        self.assertEqual(self.custom_field('weekday').count(), 0)
        self.page.locator('#templateSubject').fill('Request for {{weekday}}')
        self.custom_fields_are(['weekday'])
        self.page.locator('#templateBody').fill('Day: {{weekday}}. Again: {{weekday}}.')
        self.custom_fields_are(['weekday'])
        self.custom_field('weekday').fill('Tuesday')
        self.assertEqual(self.page.locator('#subject').input_value(), 'Request for Tuesday')
        self.assertEqual(self.page.locator('#body').input_value().count('Tuesday'), 2)
        self.assertNotIn('{{weekday}}', self.page.locator('#body').input_value())

    def test_required_custom_field_checks_whitespace_and_becomes_optional(self):
        self.apply_template('Request', 'Day: {{req:weekday}}')
        self.custom_fields_are(['weekday'], ['weekday'])
        self.custom_field('weekday').fill('   ')
        self.page.locator('#createEmail').click()
        self.assertIsNone(self.mailto())
        self.custom_field('weekday').fill('Tuesday')
        self.page.locator('#createEmail').click()
        self.assertIsNotNone(self.mailto())
        self.assertIn('Tuesday', self.mailto())
        self.apply_template('Request', 'Day: {{weekday}}')
        self.custom_fields_are(['weekday'])
        self.custom_field('weekday').fill('')
        self.page.evaluate('window.testMailto = null')
        self.page.locator('#createEmail').click()
        self.assertIsNotNone(self.mailto())

    def test_custom_values_survive_switching_removal_and_readding_the_variable(self):
        self.apply_template('Request', 'Day: {{req:weekday}}')
        self.custom_field('weekday').fill('Monday')
        self.choose('accountPause')
        self.custom_fields_are([])
        self.assertFalse(self.custom_field('weekday').is_visible())
        self.assertTrue(self.custom_field('weekday').is_disabled())
        self.assertNotIn('Monday', self.page.locator('#body').input_value())
        self.apply_template('Request', 'Day: {{req:weekday}}')
        self.custom_fields_are(['weekday'], ['weekday'])
        self.assertEqual(self.custom_field('weekday').input_value(), 'Monday')
        self.apply_template('Request', 'No custom fields.')
        self.custom_fields_are([])
        self.page.locator('#createEmail').click()
        self.assertIsNotNone(self.mailto())
        self.assertNotIn('Monday', self.mailto())
        self.apply_template('Request', 'Day: {{weekday}}')
        self.assertEqual(self.custom_field('weekday').input_value(), 'Monday')
        self.assertIn('Monday', self.page.locator('#body').input_value())

    def test_edited_template_custom_fields_are_hidden_by_discarding_the_edits_and_on_the_page_without_a_link(self):
        self.apply_template('Route {{req:route_id}}', 'Day: {{weekday}}')
        self.custom_fields_are(['route_id', 'weekday'], ['route_id'])
        self.open_link(self.page, URL)
        self.choose('custom')
        self.custom_fields_are([])
        self.apply_template('Route {{req:route_id}}', 'Day: {{weekday}}')
        self.custom_fields_are(['route_id', 'weekday'], ['route_id'])
        self.page.locator('#discardTemplateEdits').click()
        self.custom_fields_are([])
        self.fields_are(['date', 'start'], ['date'])

    def test_custom_conditions_activate_fields_and_comments_do_not(self):
        self.apply_template('{{!-- {{req:ignored}} --}}Request',
                            '{{#if weekday}}Day set.{{else}}No day.{{/if}} {{#unless req:route_id}}No route.{{/unless}}')
        self.custom_fields_are(['weekday', 'route_id'], ['route_id'])
        self.assertEqual(self.custom_field('ignored').count(), 0)
        self.assertIn('No day.', self.page.locator('#body').input_value())
        self.custom_field('weekday').fill('Tuesday')
        self.custom_field('route_id').fill('ROUTE1')
        body = self.page.locator('#body').input_value()
        self.assertIn('Day set.', body)
        self.assertNotIn('No route.', body)
        self.assertNotIn('Tuesday', body)
        self.assertNotIn('ROUTE1', body)

    def test_custom_field_names_do_not_replace_existing_form_controls(self):
        self.apply_template('Request {{req:subject}}', '{{type}} {{body}} {{language}}')
        self.custom_fields_are(['subject', 'type', 'body', 'language'], ['subject'])
        for name, value in [('subject', 'SUBJECT1'), ('type', 'TYPE1'), ('body', 'BODY1'), ('language', 'LANGUAGE1')]:
            self.custom_field(name).fill(value)
        self.assertEqual(self.page.locator('#type').input_value(), 'custom')
        self.assertEqual(self.page.locator('#language').input_value(), 'en')
        self.assertEqual(self.page.locator('#subject').input_value(), 'Request SUBJECT1')
        self.assertIn('TYPE1 BODY1 LANGUAGE1', self.page.locator('#body').input_value())
        for name in ['type', 'subject', 'body', 'language']:
            self.assertEqual(self.page.locator(f'#{name}').count(), 1)

    def test_custom_fields_preserve_standard_control_types_and_translate_their_markers(self):
        self.apply_template('Request {{date}}', '{{start}} {{details}} {{req:weekday}}')
        self.fields_are(['date', 'start', 'details'])
        self.custom_fields_are(['weekday'], ['weekday'])
        self.assertEqual(self.page.locator('#date').get_attribute('type'), 'date')
        self.assertEqual(self.page.locator('#start').get_attribute('type'), 'time')
        self.assertEqual(self.page.locator('#details').evaluate('el => el.tagName'), 'TEXTAREA')
        self.page.set_viewport_size({'width': 375, 'height': 812})
        self.page.locator('#language').select_option('ru')
        label = self.page.locator('#customFields label').inner_text()
        self.assertIn('weekday', label)
        self.assertIn('· обязательно', label)
        self.assertTrue(self.page.evaluate('document.documentElement.scrollWidth <= innerWidth'))

    def test_custom_fields_update_without_overwriting_a_manual_draft(self):
        self.apply_template('Request', 'Day: {{weekday}}')
        self.custom_field('weekday').fill('Monday')
        self.page.locator('#body').fill('My manual draft')
        self.choose('accountPause')
        self.custom_fields_are([])
        self.assertEqual(self.page.locator('#body').input_value(), 'My manual draft')
        self.page.locator('#regenerate').click()
        self.assertNotIn('Monday', self.page.locator('#body').input_value())
        self.apply_template('Request', 'Day: {{weekday}}')
        self.assertEqual(self.custom_field('weekday').input_value(), 'Monday')
        self.assertIn('Monday', self.page.locator('#body').input_value())


    def test_long_custom_field_labels_wrap_on_mobile(self):
        name = 'long_' * 30 + 'field'
        self.page.set_viewport_size({'width': 375, 'height': 812})
        self.apply_template('Request', '{{' + name + '}}')
        self.custom_fields_are([name])
        self.assertTrue(self.page.evaluate('document.documentElement.scrollWidth <= innerWidth'))


    def test_custom_field_names_do_not_collide_with_requirement_marker_ids(self):
        self.apply_template('Day {{weekday}}', 'Note: {{req:weekdayRequirement}}')
        self.assertEqual(self.custom_field('weekdayRequirement').count(), 1)
        self.custom_fields_are(['weekday', 'weekdayRequirement'], ['weekdayRequirement'])
        self.custom_field('weekday').fill('Tuesday')
        self.custom_field('weekdayRequirement').fill('Extra note')
        self.assertEqual(self.page.locator('#subject').input_value(), 'Day Tuesday')
        self.assertIn('Extra note', self.page.locator('#body').input_value())
        ids = self.page.locator('[id]').evaluate_all('elements => elements.map(el => el.id)')
        self.assertEqual(len(ids), len(set(ids)))


    def test_default_custom_value_prefills_the_input_and_email(self):
        self.apply_template('Day {{weekday "Monday"}}', 'Day: {{weekday}}')
        self.custom_fields_are(['weekday'])
        self.assertEqual(self.custom_field('weekday').input_value(), 'Monday')
        self.assertEqual(self.page.locator('#subject').input_value(), 'Day Monday')
        self.assertIn('Day: Monday', self.page.locator('#body').input_value())
        self.page.locator('#createEmail').click()
        self.assertIsNotNone(self.mailto())

    def test_default_value_satisfies_required_fields_and_manual_clear_stays_empty(self):
        self.apply_template('Request', 'Day {{req:weekday "Monday"}}')
        self.custom_fields_are(['weekday'], ['weekday'])
        self.page.locator('#createEmail').click()
        self.assertIsNotNone(self.mailto())
        self.custom_field('weekday').fill('')
        self.page.evaluate('window.testMailto = null')
        self.page.locator('#createEmail').click()
        self.assertIsNone(self.mailto())
        self.assertEqual(self.custom_field('weekday').input_value(), '')
        self.choose('accountPause')
        self.choose('custom')
        self.assertEqual(self.custom_field('weekday').input_value(), '')
        self.apply_template('Request', 'Day {{weekday "Tuesday"}}')
        self.assertEqual(self.custom_field('weekday').input_value(), '')
        self.page.locator('#createEmail').click()
        self.assertIsNotNone(self.mailto())

    def test_manual_values_have_priority_over_changed_defaults(self):
        self.apply_template('Request', 'Day {{weekday "Monday"}}')
        self.custom_field('weekday').fill('Wednesday')
        self.apply_template('Request', 'Day {{weekday "Tuesday"}}')
        self.assertEqual(self.custom_field('weekday').input_value(), 'Wednesday')
        self.choose('accountPause')
        self.choose('custom')
        self.assertEqual(self.custom_field('weekday').input_value(), 'Wednesday')

    def test_untouched_values_follow_template_defaults_and_reload(self):
        self.apply_template('Request', 'Day {{weekday "Monday"}}')
        self.assertEqual(self.custom_field('weekday').input_value(), 'Monday')
        self.apply_template('Request', 'Day {{weekday "Tuesday"}}')
        self.assertEqual(self.custom_field('weekday').input_value(), 'Tuesday')
        self.apply_template('Request', 'Day {{weekday}}')
        self.assertEqual(self.custom_field('weekday').input_value(), '')
        self.apply_template('Request', 'Day {{weekday "Thursday"}}')
        self.page.reload()
        self.choose('custom')
        self.assertEqual(self.custom_field('weekday').input_value(), 'Thursday')

    def test_native_date_and_time_defaults_use_input_formats_and_render_formatted_values(self):
        self.page.goto(URL)
        self.apply_template('Date {{req:date "2026-10-13"}}', '{{start "09:00"}} {{end "13:00"}} {{block}}')
        self.fields_are(['date', 'start', 'end'], ['date'])
        self.assertEqual(self.page.locator('#date').input_value(), '2026-10-13')
        self.assertEqual(self.page.locator('#start').input_value(), '09:00')
        self.assertEqual(self.page.locator('#end').input_value(), '13:00')
        self.assertIn('October 13, 2026', self.page.locator('#subject').input_value())
        self.assertIn('9:00 AM–1:00 PM', self.page.locator('#body').input_value())

    def test_default_standard_text_values_are_not_appended_twice(self):
        self.apply_template('Request', '{{req:station "DAX5"}} {{name "Test Driver"}} {{details "Extra details"}}')
        self.fields_are(['station', 'name', 'details'], ['station'])
        body = self.page.locator('#body').input_value()
        for value in ['DAX5', 'Test Driver', 'Extra details']:
            self.assertEqual(body.count(value), 1)

    def test_default_name_does_not_become_a_manual_preference(self):
        self.apply_template('Request', '{{name "Default One"}}')
        self.assertEqual(self.page.locator('#name').input_value(), 'Default One')
        self.page.locator('#language').select_option('ru')
        self.page.reload()
        self.choose('custom')
        self.apply_template('Request', '{{name "Default Two"}}')
        self.assertEqual(self.page.locator('#name').input_value(), 'Default Two')

    def test_persisted_manual_name_wins_over_a_default(self):
        self.choose('accountPause')
        self.page.locator('#name').fill('My Name')
        self.page.locator('#name').blur()
        self.page.reload()
        self.apply_template('Request', '{{name "Template Name"}}')
        self.assertEqual(self.page.locator('#name').input_value(), 'My Name')

    def test_clearing_default_start_removes_the_subject_comma(self):
        self.apply_template('Request {{date}}, {{start "09:00"}}', 'Hello support.')
        self.assertEqual(self.page.locator('#subject').input_value(), 'Request October 1, 2026, 9:00 AM')
        self.page.locator('#start').fill('')
        self.assertEqual(self.page.locator('#subject').input_value(), 'Request October 1, 2026')
        self.page.locator('#body').fill('Manual draft')
        self.page.locator('#date').fill('2026-10-02')
        self.assertFalse(self.page.locator('#pendingNotice').is_visible())
        self.assertEqual(self.page.locator('#start').input_value(), '')
        self.assertEqual(self.page.locator('#subject').input_value(), 'Request October 2, 2026')
        self.assertEqual(self.page.locator('#body').input_value(), 'Manual draft')
        self.page.locator('#start').fill('10:30')
        self.assertEqual(self.page.locator('#subject').input_value(), 'Request October 2, 2026, 10:30 AM')

    def test_copy_one_line_produces_a_json_string_without_changing_the_draft(self):
        self.page.evaluate('''Object.defineProperty(navigator, 'clipboard', {
          configurable: true, value: {writeText: async text => {window.testCopied = text;}}
        });''')
        self.page.locator('#body').fill('First "quoted" line\\folder\nSecond\tline\nРусский 😀\u2028Next\u2029End')
        body = self.page.locator('#body').input_value()
        button = self.page.locator('#copyOneLine')
        self.assertEqual(button.count(), 1)
        self.copy_action('copyOneLine')
        copied = self.page.evaluate('window.testCopied')
        self.assertEqual(json.loads(copied), body)
        self.assertFalse(any(char in copied for char in '\n\r\u2028\u2029'))
        self.assertEqual(self.page.locator('#body').input_value(), body)
        self.assertIn('JSON', self.page.locator('#actionStatus').inner_text())

    def test_regular_copy_keeps_the_original_multiline_text(self):
        self.page.evaluate('''Object.defineProperty(navigator, 'clipboard', {
          configurable: true, value: {writeText: async text => {window.testCopied = text;}}
        });''')
        self.page.locator('#body').fill('First "quoted" line\nSecond line\\folder')
        body = self.page.locator('#body').input_value()
        self.copy_action('copy')
        self.assertEqual(self.page.evaluate('window.testCopied'), body)
        self.assertEqual(self.page.locator('#actionStatus').inner_text(), 'Email body copied.')

    def test_copy_one_line_falls_back_to_copying_the_serialized_text(self):
        self.page.evaluate('''Object.defineProperty(navigator, 'clipboard', {
          configurable: true, value: {writeText: async () => {throw new Error('Denied');}}
        });
        document.execCommand = command => {
          if (command !== 'copy') return false;
          window.testCopied = document.activeElement.value;
          return true;
        };''')
        self.page.locator('#body').fill('First "quoted" line\nSecond line')
        body = self.page.locator('#body').input_value()
        button = self.page.locator('#copyOneLine')
        self.assertEqual(button.count(), 1)
        self.copy_action('copyOneLine')
        self.assertEqual(json.loads(self.page.evaluate('window.testCopied')), body)
        self.assertIn('JSON', self.page.locator('#actionStatus').inner_text())

    def test_copy_one_line_offers_the_json_string_when_both_clipboard_methods_fail(self):
        self.page.evaluate('''Object.defineProperty(navigator, 'clipboard', {
          configurable: true, value: {writeText: async () => {throw new Error('Denied');}}
        });
        document.execCommand = () => false;
        window.prompt = (message, text) => {window.testPromptText = text; return null;};''')
        self.page.locator('#body').fill('First "quoted" line\nSecond line')
        body = self.page.locator('#body').input_value()
        button = self.page.locator('#copyOneLine')
        self.assertEqual(button.count(), 1)
        self.copy_action('copyOneLine')
        self.assertEqual(json.loads(self.page.evaluate('window.testPromptText')), body)
        self.assertEqual(self.page.locator('#body').input_value(), body)
        self.assertNotIn('copied', self.page.locator('#actionStatus').inner_text())

    def test_copy_one_line_checks_required_fields_before_copying(self):
        self.page.evaluate('''Object.defineProperty(navigator, 'clipboard', {
          configurable: true, value: {writeText: async text => {window.testCopied = text;}}
        });''')
        self.page.locator('#date').fill('')
        button = self.page.locator('#copyOneLine')
        self.assertEqual(button.count(), 1)
        self.copy_action('copyOneLine')
        self.assertIsNone(self.page.evaluate('window.testCopied'))
        self.assertFalse(self.page.locator('#date').evaluate('el => el.checkValidity()'))

    def test_copy_one_line_is_translated_and_fits_narrow_layouts(self):
        self.page.locator('#language').select_option('ru')
        button = self.page.locator('#copyOneLine')
        self.assertEqual(button.count(), 1)
        toggle = self.page.locator('#copyMenu > summary')
        self.assertEqual(toggle.count(), 1)
        expect(toggle).to_have_accessible_name('Копировать')
        for width in [900, 375]:
            with self.subTest(width=width):
                self.page.set_viewport_size({'width': width, 'height': 900})
                self.assertFalse(button.is_visible())
                toggle.click()
                self.assertFalse(button.is_visible())
                self.page.locator('#copyMore').click()
                self.assertTrue(button.is_visible())
                self.assertEqual(button.inner_text(), 'Копировать одной строкой')
                self.assertEqual(self.page.locator('#copyJson').inner_text(), 'Копировать как JSON-объект')
                self.assertTrue(self.page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
                self.page.keyboard.press('Escape')

    def test_copy_json_object_exports_selected_recipients_and_the_current_draft(self):
        self.page.evaluate('''Object.defineProperty(navigator, 'clipboard', {
          configurable: true, value: {writeText: async text => {window.testCopied = text;}}
        });''')
        self.page.locator('#sendJeff').check()
        self.page.locator('#sendCustom').check()
        self.page.locator('#emailCustom').fill('driver@example.com')
        self.page.locator('#subject').fill('Review "late" delivery — русский')
        self.page.locator('#body').fill('First "quoted" line\\folder\nSecond\tline 😀')
        subject = self.page.locator('#subject').input_value()
        body = self.page.locator('#body').input_value()
        self.copy_action('copyJson')
        copied = json.loads(self.page.evaluate('window.testCopied'))
        self.assertEqual(copied, {
            'to': [self.page.locator('#emailSupport').input_value(), self.page.locator('#emailJeff').input_value(), 'driver@example.com'],
            'subject': subject, 'body': body,
        })
        self.assertEqual(self.page.locator('#subject').input_value(), subject)
        self.assertEqual(self.page.locator('#body').input_value(), body)
        self.assertFalse(self.page.locator('#copyMenu').evaluate('el => el.open'))
        self.assertEqual(self.page.locator('#actionStatus').inner_text(), 'Email copied as a JSON object.')

    def test_copy_json_object_omits_unselected_and_duplicate_recipients(self):
        self.page.evaluate('''Object.defineProperty(navigator, 'clipboard', {
          configurable: true, value: {writeText: async text => {window.testCopied = text;}}
        });''')
        self.page.locator('#sendCustom').check()
        address = self.page.locator('#emailSupport').input_value()
        self.page.locator('#emailCustom').fill(address.upper())
        self.copy_action('copyJson')
        self.assertEqual(json.loads(self.page.evaluate('window.testCopied'))['to'], [address])
        self.page.locator('#sendSupport').uncheck()
        self.page.locator('#emailCustom').fill('only@example.com')
        self.copy_action('copyJson')
        self.assertEqual(json.loads(self.page.evaluate('window.testCopied'))['to'], ['only@example.com'])

    def test_copy_json_object_requires_selected_valid_recipients(self):
        self.page.evaluate('''Object.defineProperty(navigator, 'clipboard', {
          configurable: true, value: {writeText: async text => {window.testCopied = text;}}
        });''')
        self.page.locator('#sendSupport').uncheck()
        self.copy_action('copyJson')
        self.assertIsNone(self.page.evaluate('window.testCopied'))
        self.assertEqual(self.page.locator('#error').inner_text(), 'Select an email recipient.')
        self.page.locator('#sendCustom').check()
        for address in ['', 'not-an-address']:
            with self.subTest(address=address):
                self.page.locator('#emailCustom').fill(address)
                self.copy_action('copyJson')
                self.assertIsNone(self.page.evaluate('window.testCopied'))
                self.assertFalse(self.page.locator('#emailCustom').evaluate('el => el.checkValidity()'))

    def test_copy_json_object_fallback_copies_the_complete_object(self):
        self.page.evaluate('''Object.defineProperty(navigator, 'clipboard', {configurable: true, value: undefined});
        document.execCommand = () => {window.testCopied = document.activeElement.value; return true;};''')
        self.copy_action('copyJson')
        copied = json.loads(self.page.evaluate('window.testCopied'))
        self.assertEqual(copied['to'], [self.page.locator('#emailSupport').input_value()])
        self.assertEqual(copied['subject'], self.page.locator('#subject').input_value())
        self.assertEqual(copied['body'], self.page.locator('#body').input_value())

    def test_copy_json_object_manual_fallback_offers_the_complete_object(self):
        self.page.evaluate('''Object.defineProperty(navigator, 'clipboard', {configurable: true, value: undefined});
        document.execCommand = () => false;
        window.prompt = (message, text) => {window.testPromptText = text; return null;};''')
        self.copy_action('copyJson')
        copied = json.loads(self.page.evaluate('window.testPromptText'))
        self.assertEqual(copied['body'], self.page.locator('#body').input_value())
        self.assertEqual(copied['to'], [self.page.locator('#emailSupport').input_value()])
        self.assertNotIn('copied', self.page.locator('#actionStatus').inner_text())

    def test_share_button_is_shown_only_when_the_browser_can_share(self):
        for share, shown in [('resolve', True), (None, False)]:
            with self.subTest(share=share):
                self.load_with_share(share)
                self.assertEqual(self.page.locator('#share').is_visible(), shown)

    def test_copy_text_and_create_email_work_without_a_share_api(self):
        self.load_with_share(None)
        self.page.evaluate('''Object.defineProperty(navigator, 'clipboard', {
          configurable: true, value: {writeText: async text => {window.testCopied = text;}}
        });''')
        self.page.locator('#body').fill('Edited by hand')
        self.copy_action('copy')
        self.assertEqual(self.page.evaluate('window.testCopied'), 'Edited by hand')
        self.assertEqual(self.page.locator('#actionStatus').inner_text(), 'Email body copied.')
        self.page.locator('#createEmail').click()
        self.assertIn('mailto:', self.mailto())

    def test_share_passes_only_the_current_email_body(self):
        self.load_with_share()
        for recipient in ['sendSupport', 'sendJeff', 'sendCustom']:
            self.page.locator(f'#{recipient}').uncheck()
        body = 'Hello support,\n\nMy block was cancelled.\n  Second paragraph'
        self.page.locator('#body').fill(body)
        self.page.locator('#share').click()
        self.assertEqual(self.page.evaluate('window.testShares'), [{'text': body}])
        self.assertEqual(self.page.locator('#actionStatus').inner_text(), 'Email body shared.')

    def test_share_button_shows_the_icon_of_the_platform(self):
        platforms = [('MacIntel', 'apple'), ('iPhone', 'apple'), ('iPad', 'apple'), ('iPod', 'apple'),
                     ('Linux x86_64', 'dots'), ('Win32', 'dots')]
        for platform, icon in platforms:
            with self.subTest(platform=platform):
                self.load_with_share(platform=platform)
                icons = self.page.locator('#share svg[data-icon]')
                self.assertEqual(icons.count(), 1)
                self.assertEqual(icons.get_attribute('data-icon'), icon)
                self.assertTrue(icons.is_visible())

    def test_share_button_name_and_tooltip_follow_the_language(self):
        self.load_with_share()
        for language, name in [('en', 'Share'), ('ru', 'Поделиться'), ('en', 'Share')]:
            with self.subTest(language=language):
                self.page.locator('#language').select_option(language)
                self.assertEqual(self.page.get_by_role('button', name=name, exact=True).count(), 1)
                self.assertEqual(self.page.locator('#share').get_attribute('aria-label'), name)
                self.assertEqual(self.page.locator('#share').get_attribute('title'), name)

    def test_share_refuses_what_copy_text_refuses_and_shares_nothing(self):
        def missing_date():
            """Clear the required date."""
            self.page.locator('#date').fill('')

        def template_changed_after_edit():
            """Hand-edit the body, then choose another template so the email is out of date."""
            self.page.locator('#body').fill('Edited by hand')
            self.choose('accountPause')
            self.assertTrue(self.page.locator('#pendingNotice').is_visible())

        def empty_body():
            """Clear the email body."""
            self.page.locator('#body').fill('')

        def empty_subject():
            """Clear the email subject."""
            self.page.locator('#subject').fill('')

        def remaining_variable():
            """Leave an unreplaced template variable in the body."""
            self.page.locator('#body').fill('Hello {{station}}')

        cases = [
            (missing_date, 'Check the highlighted fields, then select “Create email”.'),
            (template_changed_after_edit, 'The template has changed. Select “Update from template”, then review the email.'),
            (empty_body, 'Enter an email subject and body.'),
            (empty_subject, 'Enter an email subject and body.'),
            (remaining_variable, 'The email still contains template variables. Replace them with actual values.'),
        ]
        for prepare, message in cases:
            with self.subTest(case=prepare.__name__):
                self.load_with_share()
                prepare()
                self.page.locator('#share').click()
                self.assertEqual(self.page.locator('#error').inner_text(), message)
                self.assertEqual(self.page.evaluate('window.testShares'), [])
                self.assertEqual(self.page.locator('#actionStatus').inner_text(), '')
        self.load_with_share()
        self.page.locator('#date').fill('')
        self.page.locator('#share').click()
        self.assertFalse(self.page.locator('#date').evaluate('el => el.checkValidity()'))

    def share_and_settle(self):
        """Tap Share and wait until exactly one share call has been recorded."""
        self.page.locator('#share').click()
        self.page.wait_for_function('window.testShares.length === 1')

    def test_cancelling_the_share_menu_shows_no_message_and_clears_the_previous_one(self):
        self.load_with_share('abort')
        self.page.evaluate('''Object.defineProperty(navigator, 'clipboard', {
          configurable: true, value: {writeText: async text => {window.testCopied = text;}}
        });''')
        self.page.locator('#body').fill('Edited by hand')
        self.copy_action('copy')
        self.assertEqual(self.page.locator('#actionStatus').inner_text(), 'Email body copied.')
        self.share_and_settle()
        self.assertEqual(self.page.locator('#actionStatus').inner_text(), '')

    def test_share_status_messages_are_translated_and_failures_point_to_copy_text(self):
        messages = [('resolve', 'Email body shared.', 'Текст письма передан.'),
                    ('error', 'Sharing is unavailable. Use Copy text.', 'Поделиться не удалось. Воспользуйся копированием.')]
        for share, english, russian in messages:
            with self.subTest(share=share):
                self.load_with_share(share)
                self.share_and_settle()
                self.assertEqual(self.page.locator('#actionStatus').inner_text(), english)
                self.page.locator('#language').select_option('ru')
                self.assertEqual(self.page.locator('#actionStatus').inner_text(), russian)
                self.page.locator('#language').select_option('en')

    def test_a_share_rejection_without_an_error_object_points_to_copy_text(self):
        self.load_with_share('undefined-rejection')
        self.share_and_settle()
        self.assertEqual(self.page.locator('#actionStatus').inner_text(), 'Sharing is unavailable. Use Copy text.')

    def test_taps_while_the_share_menu_is_pending_do_nothing(self):
        self.load_with_share('pending')
        button = self.page.locator('#share')
        button.click()
        button.click()
        self.assertEqual(self.page.evaluate('window.testShares.length'), 1)
        self.assertTrue(button.is_enabled())
        self.assertEqual(self.page.locator('#actionStatus').inner_text(), '')
        self.assertEqual(self.page.locator('#error').inner_text(), '')

    def test_russian_narrow_layout_with_the_share_button_has_no_horizontal_scroll(self):
        self.load_with_share()
        self.page.locator('#language').select_option('ru')
        for width in [375, 320]:
            with self.subTest(width=width):
                self.page.set_viewport_size({'width': width, 'height': 812})
                box = self.page.locator('#share').bounding_box()
                self.assertGreaterEqual(box['x'], 0)
                self.assertLessEqual(box['x'] + box['width'], width)
                self.assertTrue(self.page.evaluate('document.documentElement.scrollWidth <= innerWidth'))

    def test_share_button_is_a_square_44px_touch_target(self):
        self.load_with_share()
        box = self.page.locator('#share').bounding_box()
        self.assertEqual((box['width'], box['height']), (44, 44))
        self.assertEqual(self.page.locator('#share svg').bounding_box()['width'], 20)

    def test_phone_layout_puts_create_email_on_its_own_row_and_share_and_copy_in_equal_halves(self):
        self.load_with_share()
        for width in [375, 320]:
            with self.subTest(width=width):
                self.page.set_viewport_size({'width': width, 'height': 812})
                create = self.page.locator('#createEmail').bounding_box()
                share = self.page.locator('#share').bounding_box()
                copy = self.page.locator('#copyMenu > summary').bounding_box()
                self.assertGreaterEqual(share['y'], create['y'] + create['height'])
                self.assertAlmostEqual(copy['y'], share['y'], delta=1)
                self.assertAlmostEqual(share['width'], copy['width'], delta=1)
                self.assertAlmostEqual(share['x'], create['x'], delta=1)
                self.assertAlmostEqual(copy['x'] + copy['width'], create['x'] + create['width'], delta=1)
                self.assertTrue(self.page.evaluate('document.documentElement.scrollWidth <= innerWidth'))

    def test_phone_layout_without_a_share_api_gives_copy_the_whole_second_row(self):
        self.load_with_share(None)
        for width in [375, 320]:
            with self.subTest(width=width):
                self.page.set_viewport_size({'width': width, 'height': 812})
                create = self.page.locator('#createEmail').bounding_box()
                copy = self.page.locator('#copyMenu > summary').bounding_box()
                self.assertGreaterEqual(copy['y'], create['y'] + create['height'])
                self.assertAlmostEqual(copy['x'], create['x'], delta=1)
                self.assertAlmostEqual(copy['width'], create['width'], delta=1)

    def test_desktop_layout_keeps_the_action_buttons_in_one_row(self):
        self.load_with_share()
        self.page.set_viewport_size({'width': 1200, 'height': 900})
        centres = []
        for selector in ['#createEmail', '#share', '#copyMenu > summary']:
            box = self.page.locator(selector).bounding_box()
            centres.append(box['y'] + box['height'] / 2)
        self.assertAlmostEqual(centres[0], centres[1], delta=1)
        self.assertAlmostEqual(centres[0], centres[2], delta=1)

    def test_copy_toggle_shows_an_icon_and_caret_with_a_translated_name_and_tooltip(self):
        """The Copy menu toggle is an icon and a caret; its name and tooltip follow the language."""
        toggle = self.page.locator('#copyMenu > summary')
        self.assertNotIn('Copy', toggle.inner_text())
        self.assertEqual(toggle.evaluate("el => getComputedStyle(el, '::after').content"), '"▾"')
        icon = toggle.locator('svg')
        self.assertEqual(icon.count(), 1)
        self.assertTrue(icon.is_visible())
        self.assertEqual(icon.bounding_box()['width'], 20)
        self.assertEqual(toggle.bounding_box()['height'], 44)
        for language, name in [('en', 'Copy'), ('ru', 'Копировать'), ('en', 'Copy')]:
            with self.subTest(language=language):
                self.page.locator('#language').select_option(language)
                expect(toggle).to_have_accessible_name(name)
                self.assertEqual(toggle.get_attribute('title'), name)

    def visible_copy_items(self):
        """Texts of the visible items of the open Copy menu, in the order they appear."""
        return self.page.locator('#copyMenu button:visible').all_inner_texts()

    def test_copy_menu_lists_text_and_the_share_links_then_more_which_holds_the_other_copies(self):
        self.page.locator('#copyMenu > summary').click()
        self.assertEqual(self.visible_copy_items(), ['Copy text', 'Copy share link', 'Copy short share link', 'More'])
        for item in ['copyOneLine', 'copyJson', 'copyAgentLink', 'copyShortAgentLink', 'copyTextLink', 'copyShortTextLink']:
            self.assertFalse(self.page.locator(f'#{item}').is_visible())
        self.page.locator('#copyMore').click()
        self.assertEqual(self.visible_copy_items(), [
            'Copy text', 'Copy share link', 'Copy short share link', 'More', 'Copy as one line', 'Copy as JSON object',
            'Copy JSON link', 'Copy short JSON link', 'Copy text link', 'Copy short text link'])

    def test_more_is_collapsed_on_every_opening_and_toggles_by_click_enter_and_space(self):
        toggle = self.page.locator('#copyMenu > summary')
        more = self.page.locator('#copyMore')
        items = self.page.locator('#copyJson')
        toggle.click()
        expect(more).to_have_attribute('aria-expanded', 'false')
        self.assertFalse(items.is_visible())
        for press in [more.click, lambda: more.press('Enter'), lambda: more.press('Space')]:
            more.focus()
            press()
            expect(more).to_have_attribute('aria-expanded', 'true')
            self.assertTrue(items.is_visible())
            press()
            expect(more).to_have_attribute('aria-expanded', 'false')
            self.assertFalse(items.is_visible())
        more.click()
        self.assertTrue(items.is_visible())
        self.page.keyboard.press('Escape')
        toggle.click()
        expect(more).to_have_attribute('aria-expanded', 'false')
        self.assertFalse(items.is_visible())
        more.click()
        items.click()
        toggle.click()
        expect(more).to_have_attribute('aria-expanded', 'false')
        self.assertFalse(items.is_visible())

    def test_hovering_over_more_changes_nothing(self):
        self.page.locator('#copyMenu > summary').click()
        more = self.page.locator('#copyMore')
        resting = more.screenshot()
        more.hover()
        self.assertEqual(more.screenshot(), resting)
        expect(more).to_have_attribute('aria-expanded', 'false')
        self.assertFalse(self.page.locator('#copyJson').is_visible())

    def test_escape_outside_click_and_selecting_an_item_under_more_close_the_whole_menu(self):
        toggle = self.page.locator('#copyMenu > summary')
        menu = self.page.locator('#copyMenu')
        items = self.page.locator('#copyJson')
        for dismiss, focus_returns in [(lambda: self.page.keyboard.press('Escape'), True),
                                       (lambda: self.page.locator('#emailHeading').click(), False),
                                       (lambda: items.click(), False)]:
            toggle.click()
            self.page.locator('#copyMore').click()
            self.assertTrue(items.is_visible())
            dismiss()
            self.assertFalse(menu.evaluate('el => el.open'))
            self.assertFalse(items.is_visible())
            if focus_returns:
                self.assertTrue(toggle.evaluate('el => el === document.activeElement'))

    def test_more_is_translated(self):
        self.page.locator('#language').select_option('ru')
        self.page.locator('#copyMenu > summary').click()
        self.assertEqual(self.page.locator('#copyMore').inner_text(), 'Ещё')

    def test_more_shows_a_caret_that_follows_its_state_and_its_items_line_up_inside_the_viewport(self):
        self.page.locator('#copyMenu > summary').click()
        more = self.page.locator('#copyMore')
        caret = lambda: more.evaluate("el => getComputedStyle(el, '::after').content")
        self.assertEqual(caret(), '"▾"')
        more.click()
        self.assertEqual(caret(), '"▴"')
        for width in [900, 375, 320]:
            with self.subTest(width=width):
                self.page.set_viewport_size({'width': width, 'height': 812})
                # The menu opens upward from the Copy button, so the page is scrolled to put the button at the bottom edge:
                # the open menu with all its items is about 520px high and fits the viewport from there.
                self.page.locator('#copyMenu').evaluate('el => el.scrollIntoView({block: "end"})')
                # The page bounds the menu to the room above the button on its scroll event, which the browser fires on the
                # next frame; until then the menu keeps the bound of the old scroll position. Measuring waits for two frames,
                # so every item is measured after the menu has its final height.
                self.page.evaluate('() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))')
                boxes = [self.page.locator(f'#{item}').bounding_box()
                         for item in ['copy', 'copyShareLink', 'copyShortShareLink', 'copyMore', 'copyOneLine', 'copyJson',
                                     'copyAgentLink', 'copyShortAgentLink', 'copyTextLink', 'copyShortTextLink']]
                self.assertEqual(len({box['x'] for box in boxes}), 1)
                self.assertEqual(len({box['width'] for box in boxes}), 1)
                for upper, lower in zip(boxes, boxes[1:]):
                    self.assertEqual(lower['y'] - (upper['y'] + upper['height']), 4)
                for box in boxes:
                    self.assertGreaterEqual(box['x'], 0)
                    self.assertGreaterEqual(box['y'], 0)
                    self.assertLessEqual(box['x'] + box['width'], width)
                self.assertTrue(self.page.evaluate('document.documentElement.scrollWidth <= innerWidth'))

    def test_the_open_copy_menu_fits_the_viewport_and_scrolls_inside_itself_to_reach_every_item(self):
        items = ['copy', 'copyShareLink', 'copyShortShareLink', 'copyMore', 'copyOneLine', 'copyJson',
                 'copyAgentLink', 'copyShortAgentLink', 'copyTextLink', 'copyShortTextLink']
        for width in [900, 375]:
            with self.subTest(width=width):
                # The page as a visitor first sees it, scrolled to its end: the Copy button is as high in the viewport as it
                # gets, with only the content below it left. (A custom template's taller form moves it still higher.)
                self.page.set_viewport_size({'width': width, 'height': 812})
                self.page.goto(URL)
                self.page.evaluate('window.scrollTo(0, document.documentElement.scrollHeight)')
                self.page.locator('#copyMenu > summary').click()
                self.page.locator('#copyMore').click()
                menu = self.page.locator('.copy-options')
                box = menu.bounding_box()
                self.assertGreaterEqual(box['y'], 0)
                self.assertLessEqual(box['y'] + box['height'], self.page.locator('#copyMenu > summary').bounding_box()['y'])
                self.assertEqual(menu.evaluate('el => getComputedStyle(el).overflowY'), 'auto')
                for item in items:
                    with self.subTest(item=item):
                        self.page.locator(f'#{item}').evaluate('el => el.scrollIntoView({block: "nearest"})')
                        box, item_box = menu.bounding_box(), self.page.locator(f'#{item}').bounding_box()
                        self.assertGreaterEqual(box['y'], 0)
                        self.assertGreaterEqual(item_box['y'], box['y'])
                        self.assertLessEqual(item_box['y'] + item_box['height'], box['y'] + box['height'])

    def test_the_open_copy_menu_of_the_custom_template_stays_inside_the_viewport_and_scrolls_to_every_item(self):
        items = ['copy', 'copyShareLink', 'copyShortShareLink', 'copyMore', 'copyOneLine', 'copyJson',
                 'copyAgentLink', 'copyShortAgentLink', 'copyTextLink', 'copyShortTextLink']
        for width in [900, 1200]:
            with self.subTest(width=width):
                # The custom template's taller form leaves the least room above the Copy button, which only a script can measure.
                self.page.set_viewport_size({'width': width, 'height': 812})
                self.page.goto(URL)
                self.choose('custom')
                self.page.evaluate('window.scrollTo(0, document.documentElement.scrollHeight)')
                self.page.locator('#copyMenu > summary').click()
                self.page.locator('#copyMore').click()
                menu = self.page.locator('.copy-options')
                box = menu.bounding_box()
                self.assertGreaterEqual(box['y'], 0)
                self.assertLessEqual(box['y'] + box['height'], self.page.locator('#copyMenu > summary').bounding_box()['y'])
                for item in items:
                    with self.subTest(item=item):
                        self.page.locator(f'#{item}').evaluate('el => el.scrollIntoView({block: "nearest"})')
                        box, item_box = menu.bounding_box(), self.page.locator(f'#{item}').bounding_box()
                        self.assertGreaterEqual(box['y'], 0)
                        self.assertGreaterEqual(item_box['y'], box['y'])
                        self.assertLessEqual(item_box['y'] + item_box['height'], box['y'] + box['height'])

    def test_copy_menu_supports_keyboard_and_dismissal(self):
        toggle = self.page.locator('#copyMenu > summary')
        self.assertEqual(toggle.count(), 1)
        self.assertFalse(self.page.locator('#copy').is_visible())
        toggle.focus()
        toggle.press('Enter')
        self.assertTrue(self.page.locator('#copy').is_visible())
        toggle.press('Tab')
        self.assertTrue(self.page.locator('#copy').evaluate('el => el === document.activeElement'))
        self.page.keyboard.press('Escape')
        self.assertFalse(self.page.locator('#copy').is_visible())
        self.assertTrue(toggle.evaluate('el => el === document.activeElement'))
        toggle.press('Space')
        self.assertTrue(self.page.locator('#copy').is_visible())
        for _ in range(5):
            self.page.keyboard.press('Tab')
        self.assertTrue(self.page.locator('.help > summary').evaluate('el => el === document.activeElement'))
        self.page.keyboard.press('Escape')
        self.assertFalse(self.page.locator('#copy').is_visible())
        self.assertTrue(toggle.evaluate('el => el === document.activeElement'))
        toggle.press('Enter')
        self.page.locator('#emailHeading').click()
        self.assertFalse(self.page.locator('#copy').is_visible())

    def decode_link(self, link, page=None):
        """Decodes a share link in the page with the page's own module; returns {state, problems}."""
        return (page or self.page).evaluate('link => FlexShareLink.decode(new URL(link).hash)', link)

    def test_copy_share_link_copies_the_current_address_without_checking_the_draft(self):
        self.page.evaluate('''Object.defineProperty(navigator, 'clipboard', {
          configurable: true, value: {writeText: async text => {window.testCopied = text;}}
        });''')
        self.page.locator('#body').fill('Manual draft')
        self.page.locator('#date').fill('')
        self.assertEqual(self.page.locator('#copyShareLink').count(), 1)
        self.copy_action('copyShareLink')
        self.page.wait_for_function('window.testCopied !== undefined')
        copied = self.page.evaluate('window.testCopied')
        self.assertEqual(copied, self.page.evaluate('location.href'))
        self.assertRegex(copied, '^' + re.escape(URL) + r'#v1u?\.')
        state = self.decode_link(copied)['state']
        self.assertEqual(state['edits']['body'], 'Manual draft')
        self.assertEqual(state['fields']['date'], '')
        self.assertEqual(self.page.locator('#actionStatus').inner_text(),
                         'Share link copied. It contains the data you entered, so share it only with people you trust.')
        self.assertEqual(self.page.locator('#error').inner_text(), '')

    def test_copied_links_keep_only_their_own_view_from_the_page_query(self):
        page = self.new_page()
        self.open_link(page, URL + '?view=xml&ref=mail')
        page.evaluate('''Object.defineProperty(navigator, 'clipboard', {
          configurable: true, value: {writeText: async text => {window.testCopied = text;}}
        });''')
        copied = []
        for action in ['copyShareLink', 'copyAgentLink', 'copyTextLink']:
            page.evaluate('window.testCopied = undefined')
            self.copy_action(action, page)
            page.wait_for_function('window.testCopied !== undefined')
            copied.append(page.evaluate('window.testCopied'))
        fragment = page.evaluate('location.hash')
        self.assertEqual(copied, [URL + fragment, URL + '?view=json' + fragment, URL + '?view=text' + fragment])

    def test_copy_share_link_offers_the_link_in_russian_when_both_clipboard_methods_fail(self):
        self.page.evaluate('''Object.defineProperty(navigator, 'clipboard', {configurable: true, value: undefined});
        document.execCommand = () => false;
        window.prompt = (message, text) => {window.testPromptMessage = message; window.testPromptText = text; return null;};''')
        self.page.locator('#language').select_option('ru')
        self.page.locator('#copyMenu > summary').click()
        self.assertEqual(self.page.locator('#copyShareLink').inner_text(), 'Копировать ссылку')
        self.page.locator('#copyShareLink').click()
        self.page.wait_for_function('window.testPromptText !== undefined')
        self.assertEqual(self.page.evaluate('window.testPromptText'), self.page.evaluate('location.href'))
        self.assertEqual(self.page.evaluate('window.testPromptMessage'), 'Скопируй ссылку с помощью Ctrl/Cmd+C:')
        self.assertEqual(self.page.locator('#actionStatus').inner_text(),
                         'Автоматическое копирование недоступно. Скопируй ссылку из диалога.')

    def address_link(self, page, done):
        """Decodes the address bar's share link until done(decoded) holds or about a second passes, as the page
        encodes asynchronously; returns the last decoded link."""
        for _ in range(50):
            decoded = self.decode_link(page.evaluate('location.href'), page)
            if done(decoded):
                break
            page.wait_for_timeout(20)
        return decoded

    def assert_address_state(self, expected, page=None):
        """Asserts the address bar's share link decodes to expected, once the page's pending encode has finished. The
        manual edits of the link also carry the bound values of the email (model), which expected leaves out."""
        page = page or self.page

        def without_model(state):
            edits = state.get('edits')
            return {**state, 'edits': {key: value for key, value in edits.items() if key != 'model'}} if edits else state
        decoded = self.address_link(page, lambda decoded: without_model(decoded['state']) == expected)
        self.assertEqual({'state': without_model(decoded['state']), 'problems': decoded['problems']}, {'state': expected, 'problems': []})
        if 'edits' in expected:
            self.assertIn('model', decoded['state']['edits'])
        self.assertRegex(page.evaluate('location.hash'), r'^#v1u?\.')

    def make_sender_draft(self, body='Manual draft'):
        """Builds a draft with a custom template, touched fields (one cleared, one hidden), a manual edit and
        recipients; returns the state its share link must hold, with no sender name set."""
        self.apply_template('Day {{weekday}}', '{{station}} {{date}}')
        self.custom_field('weekday').fill('Monday')
        self.page.locator('#station').fill('DAX5')
        self.page.locator('#date').fill('')
        self.apply_template('Station {{station}}', 'Hello {{name}}. {{date}}')
        self.page.locator('#body').fill(body)
        self.page.locator('#sendJeff').check()
        self.page.locator('#sendCustom').check()
        self.page.locator('#emailCustom').fill('friend@example.com')
        support = self.page.locator('#emailSupport').input_value()
        jeff = self.page.locator('#emailJeff').input_value()
        return {
            'template': {'key': 'custom', 'subject': 'Station {{station}}', 'body': 'Hello {{name}}. {{date}}'},
            'fields': {'date': '', 'weekday': 'Monday', 'station': 'DAX5'},
            'edits': {'subject': 'Station DAX5', 'body': body},
            'recipients': {'support': True, 'jeff': True, 'custom': True, 'address': 'friend@example.com'},
            'email': {'to': [support, jeff, 'friend@example.com'], 'subject': 'Station DAX5', 'body': body},
        }

    def assert_sender_draft(self, page=None, body='Manual draft'):
        """Asserts the page shows the draft of make_sender_draft with the given body."""
        page = page or self.page
        expect(page.locator('#body')).to_have_value(body)
        self.assertEqual(page.locator('#type').input_value(), 'custom')
        self.assertEqual(page.locator('#templateSubject').input_value(), 'Station {{station}}')
        self.assertEqual(page.locator('#templateBody').input_value(), 'Hello {{name}}. {{date}}')
        self.assertEqual(page.locator('#subject').input_value(), 'Station DAX5')
        self.assertEqual(page.locator('#draftBadge').inner_text(), 'Edited by you')
        self.assertEqual(page.locator('#station').input_value(), 'DAX5')
        self.assertEqual(page.locator('#date').input_value(), '')
        weekday = page.locator('#customFields input[data-field-key="weekday"]')
        self.assertEqual(weekday.input_value(), 'Monday')
        self.assertFalse(weekday.is_visible())
        for checkbox in ['sendSupport', 'sendJeff', 'sendCustom']:
            self.assertTrue(page.locator(f'#{checkbox}').is_checked())
        self.assertEqual(page.locator('#emailCustom').input_value(), 'friend@example.com')

    def test_address_bar_holds_the_current_draft_without_history_entries_and_a_reload_restores_it(self):
        length = self.page.evaluate('history.length')
        expected = self.make_sender_draft()
        self.assert_address_state(expected)
        self.assertEqual(self.page.evaluate('history.length'), length)
        self.page.evaluate('localStorage.clear()')
        self.page.reload()
        self.assert_sender_draft()
        self.assert_address_state(expected)
        self.assertEqual(self.page.evaluate('history.length'), length)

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

    def test_a_share_link_opens_the_senders_draft_in_another_browser_without_changing_its_storage(self):
        self.page.locator('#language').select_option('ru')
        expected = self.make_sender_draft(body='Thanks, Sender Person')
        self.page.locator('#name').fill('Sender Person')
        self.page.locator('#name').blur()
        expected['edits']['body'] = expected['email']['body'] = 'Thanks, {{name}}'
        self.assert_address_state(expected)
        link = self.page.evaluate('location.href')
        self.assertNotIn('Sender Person', json.dumps(self.decode_link(link)['state'], ensure_ascii=False))

        fresh = self.new_page()
        fresh.goto(link)
        self.assert_sender_draft(fresh, body='Thanks, {{name}}')
        self.assertEqual(fresh.locator('#name').input_value(), '')
        self.assertEqual(fresh.locator('html').get_attribute('lang'), 'en')

        saved = self.new_page({'templates': {'custom': {'subject': 'Saved subject', 'body': 'Saved body'}},
                               'name': 'Receiver Person', 'language': 'en', 'addresses': {'custom': 'mine@example.com'}})
        before = self.storage(saved)
        self.open_link(saved, link)
        self.assert_sender_draft(saved, body='Thanks, Receiver Person')
        self.assertEqual(saved.locator('#name').input_value(), 'Receiver Person')
        self.assertEqual(self.storage(saved), before)
        saved.locator('#language').select_option('ru')
        self.assertEqual(json.loads(self.storage(saved)[STORAGE_KEY])['addresses'], {'custom': 'mine@example.com'})
        self.open_link(saved, URL)
        self.assertEqual(saved.locator('#emailCustom').input_value(), 'mine@example.com')
        saved.locator('#typeButton').click()
        saved.locator('[data-key="custom"]').focus()
        saved.locator('[data-key="custom"]').press('Enter')
        self.assertEqual(saved.locator('#templateSubject').input_value(), self.page.evaluate('FLEX_CLAIMER_DATA.templates.custom.subject'))

    def test_the_senders_name_in_field_values_travels_as_a_placeholder_and_opens_as_the_recipients_name(self):
        self.apply_template('Note {{weekday}}', '{{details}} {{name}}')
        self.page.locator('#name').fill('Sender Person')
        self.page.locator('#name').blur()
        self.page.locator('#details').fill('Ask Sender Person')
        self.custom_field('weekday').fill('Sender Person day')
        decoded = self.address_link(self.page, lambda decoded: 'weekday' in decoded['state'].get('fields', {}))
        self.assertNotIn('Sender Person', json.dumps(decoded['state'], ensure_ascii=False))
        self.assertEqual(decoded['state']['fields'], {'date': '2026-10-01', 'details': 'Ask {{name}}', 'weekday': '{{name}} day'})

        saved = self.new_page({'name': 'Receiver Person'})
        self.open_link(saved, self.page.evaluate('location.href'))
        expect(saved.locator('#details')).to_have_value('Ask Receiver Person')
        self.assertEqual(saved.locator('#customFields input[data-field-key="weekday"]').input_value(), 'Receiver Person day')

    def make_link(self, state):
        """Encodes a share link state with the page's own module."""
        return URL + '#' + self.page.evaluate('state => FlexShareLink.encode(state)', state)

    def test_a_built_in_marker_opens_the_built_in_template_over_a_stored_replacement_and_notes_its_update(self):
        builtin = self.page.evaluate('FLEX_CLAIMER_DATA.templates.custom')
        fingerprint = self.page.evaluate('t => FlexShareLink.fingerprint(t.subject, t.body)', builtin)
        page = self.new_page({'templates': {'custom': {'subject': 'Saved subject', 'body': 'Saved body'}}})
        self.open_link(page, self.make_link({'template': {'key': 'custom', 'builtin': fingerprint}}))
        expect(page.locator('#templateSubject')).to_have_value(builtin['subject'])
        self.assertEqual(page.locator('#type').input_value(), 'custom')
        self.assertEqual(page.locator('#templateBody').input_value(), builtin['body'])
        self.assertFalse(page.locator('#linkNotice').is_visible())
        self.open_editor(page)
        page.locator('#templateSubject').fill('Applied subject')
        page.locator('#templateBody').fill('Applied body')
        self.assertEqual(page.locator('#subject').input_value(), 'Applied subject')

        self.open_link(page, self.make_link({'template': {'key': 'custom', 'builtin': '00000000'}}))
        expect(page.locator('#linkNotice')).to_have_text(
            'The template was updated after this link was made. The email may differ from what the sender saw.')
        self.assertEqual(page.locator('#templateSubject').input_value(), builtin['subject'])

    def test_a_damaged_link_applies_its_valid_parts_and_names_what_was_not_restored(self):
        builtin = self.page.evaluate('FLEX_CLAIMER_DATA.templates.custom')
        link = self.make_link({
            'template': {'key': 'custom', 'subject': 'Broken {{#if station}}', 'body': 'Body'},
            'fields': {'date': '2026-13-45', 'station': 'DAX5'},
            'recipients': {'support': False, 'jeff': True, 'custom': False, 'address': ''},
            'email': 'not an email',
        })
        page = self.new_page()
        self.open_link(page, link)
        notice = page.locator('#linkNotice')
        expect(notice).to_have_text('Some parts of this link could not be restored: template, field “date”, generated email')
        self.assertEqual(page.locator('#type').input_value(), 'custom')
        self.assertEqual(page.locator('#templateSubject').input_value(), builtin['subject'])
        self.assertEqual(page.locator('#station').input_value(), 'DAX5')
        self.assertEqual(page.locator('#date').input_value(), '')
        self.assertFalse(page.locator('#sendSupport').is_checked())
        self.assertTrue(page.locator('#sendJeff').is_checked())
        page.locator('#language').select_option('ru')
        self.assertEqual(notice.inner_text(), 'Не удалось восстановить часть ссылки: шаблон, поле «date», сгенерированное письмо')
        page.locator('#language').select_option('en')

        self.open_link(page, link[:len(link) // 2])
        expect(notice).to_have_text('This link is damaged or incomplete and could not be opened.')
        self.open_link(page, URL + '#v2.abc')
        expect(notice).to_have_text('This link was made by an unknown version of the page and could not be opened.')

    def test_a_share_link_pasted_into_an_open_tab_opens_its_draft(self):
        self.page.locator('#body').fill('Old draft')
        link = self.make_link({'edits': {'subject': 'Linked subject', 'body': 'Linked body'}})
        self.page.evaluate('link => { location.hash = new URL(link).hash; }', link)
        expect(self.page.locator('#body')).to_have_value('Linked body')
        self.assertEqual(self.page.locator('#subject').input_value(), 'Linked subject')
        self.assertEqual(self.page.locator('#draftBadge').inner_text(), 'Edited by you')

    def test_a_link_that_cannot_be_read_stays_in_the_address_until_the_first_edit(self):
        page = self.new_page()
        for link in [URL + '#v2.abc', URL + '#v1.damaged']:
            with self.subTest(link=link):
                self.open_link(page, link)
                expect(page.locator('#linkNotice')).to_be_visible()
                page.wait_for_timeout(300)
                self.assertEqual(page.evaluate('location.href'), link)
                page.reload()
                expect(page.locator('#linkNotice')).to_be_visible()
                page.wait_for_timeout(300)
                self.assertEqual(page.evaluate('location.href'), link)
        page.locator('#body').fill('Manual draft')
        decoded = self.address_link(page, lambda decoded: 'edits' in decoded['state'])
        self.assertEqual(decoded['state']['edits']['body'], 'Manual draft')

    def test_the_custom_type_is_labelled_other_issue_in_both_languages_and_selecting_it_does_not_open_the_editor(self):
        page = self.new_page()
        self.open_link(page, URL)
        page.locator('#typeButton').click()
        leaf = page.locator('[data-key="custom"]')
        self.assertEqual(leaf.inner_text().strip(), 'Other issue')
        leaf.focus()
        leaf.press('Enter')
        self.assertEqual(page.locator('#type').input_value(), 'custom')
        self.assertEqual(page.locator('#typeButtonText').inner_text(), 'Other issue')
        self.assertFalse(page.locator('#templateEditor').evaluate('el => el.open'))
        self.assertEqual(page.locator('#typeHint').inner_text(), 'Describe the issue in the email before sending it.')
        page.locator('#language').select_option('ru')
        self.assertEqual(page.locator('#typeButtonText').inner_text(), 'Другая проблема')
        self.assertEqual(page.locator('#typeHint').inner_text(), 'Опиши проблему в письме перед отправкой.')
        self.open_link(page, self.make_link({'template': {'key': 'removedType', 'subject': 'Old', 'body': 'Old body'}}))
        expect(page.locator('#linkNotice')).to_have_text('Типа обращения из этой ссылки больше нет. Его шаблон открыт как «Другая проблема».')
        self.assertFalse(page.locator('#templateEditor').evaluate('el => el.open'))

    def test_a_template_of_an_unknown_issue_type_opens_as_custom_and_its_marker_is_not_restored(self):
        page = self.new_page()
        self.open_link(page, URL)
        first = page.locator('#type').input_value()
        self.open_link(page, self.make_link({'template': {'key': 'removedType', 'subject': 'Old {{station}}', 'body': 'Old body'}}))
        expect(page.locator('#linkNotice')).to_have_text('The issue type from this link no longer exists. Its template opened as “Other issue”.')
        self.assertEqual(page.locator('#type').input_value(), 'custom')
        self.assertEqual(page.locator('#templateSubject').input_value(), 'Old {{station}}')
        self.assertEqual(page.locator('#templateBody').input_value(), 'Old body')
        self.assertTrue(page.locator('#station').is_visible())

        self.open_link(page, self.make_link({'template': {'key': 'removedType', 'builtin': '0123abcd'}}))
        expect(page.locator('#linkNotice')).to_have_text('Some parts of this link could not be restored: template')
        self.assertEqual(page.locator('#type').input_value(), first)

    def test_without_compression_streams_the_link_is_uncompressed_and_a_compressed_link_cannot_open(self):
        compressed = self.make_link({'fields': {'station': 'DAX5'}})
        page = self.new_page()
        page.add_init_script('delete window.CompressionStream; delete window.DecompressionStream;')
        page.goto(URL)
        page.locator('#body').fill('Manual draft')
        decoded = self.address_link(page, lambda decoded: 'edits' in decoded['state'])
        self.assertEqual(decoded['state']['edits']['body'], 'Manual draft')
        self.assertRegex(page.evaluate('location.hash'), r'^#v1u\.')
        page.reload()
        expect(page.locator('#body')).to_have_value('Manual draft')
        self.assertEqual(page.locator('#draftBadge').inner_text(), 'Edited by you')
        self.open_link(page, compressed)
        expect(page.locator('#linkNotice')).to_have_text('This browser cannot decompress this link, so it could not be opened.')
        self.assertNotEqual(page.locator('#station').input_value(), 'DAX5')

    def agent_link(self, link, view='json'):
        """The share link with the machine view of the given format in its query."""
        return URL + f'?view={view}' + link[len(URL):]

    def machine_view(self, page, link):
        """Opens a link as a new document and returns the machine view text; the page shows no form."""
        self.open_link(page, link)
        view = page.locator('#machineView')
        expect(view).to_be_visible()
        self.assertEqual(page.locator('#blockForm').count(), 0)
        return view.inner_text()

    def sender_link(self):
        """Applies a template signed with {{name}}, signs it as Sender Person and returns the share link once the
        address holds its email."""
        self.apply_template('Late block {{req:date}}', 'Hello.\n\nThank you,\n{{name}}')
        self.page.locator('#name').fill('Sender Person')
        self.page.locator('#name').blur()
        self.address_link(self.page, lambda decoded: '{{name}}' in decoded['state'].get('email', {}).get('body', ''))
        return self.page.evaluate('location.href')

    def test_an_agent_link_shows_the_stored_email_as_json_with_the_saved_name_without_changing_storage_or_the_address(self):
        link = self.sender_link()
        subject = self.page.locator('#subject').input_value()
        body = self.page.locator('#body').input_value()
        self.assertIn('Sender Person', body)
        page = self.new_page({'name': 'Receiver Person'})
        before = self.storage(page)
        agent = self.agent_link(link)
        output = json.loads(self.machine_view(page, agent))
        self.assertEqual(output, {
            'to': [self.page.locator('#emailSupport').input_value()], 'subject': subject,
            'body': body.replace('Sender Person', 'Receiver Person'), 'name': 'Receiver Person', 'complete': True, 'problems': [],
        })
        page.wait_for_timeout(300)
        self.assertEqual(page.evaluate('location.href'), agent)
        self.assertEqual(self.storage(page), before)

    def test_an_agent_link_shows_no_form_and_saves_nothing_while_its_link_is_read(self):
        link = self.sender_link()
        page = self.new_page({'name': 'Receiver Person'})
        before = self.storage(page)
        # Decompression yields nothing until the test calls testRelease(), so the link stays being read.
        page.add_init_script('''{
          const Real = window.DecompressionStream;
          const gate = new Promise(resolve => { window.testRelease = resolve; });
          window.DecompressionStream = class {
            constructor(format) {
              const inner = new Real(format);
              this.writable = inner.writable;
              this.readable = inner.readable.pipeThrough(new TransformStream({
                async transform(chunk, controller) { await gate; controller.enqueue(chunk); },
              }));
            }
          };
        }''')
        self.open_link(page, self.agent_link(link))
        page.evaluate('''() => {
          const name = document.getElementById('name');
          if (name) { name.value = 'Typed Person'; name.dispatchEvent(new Event('change', {bubbles: true})); }
        }''')
        form_while_reading = page.evaluate("!!document.getElementById('blockForm')")
        page.evaluate('window.testRelease()')
        expect(page.locator('#machineView')).to_be_visible()
        self.assertFalse(form_while_reading)
        self.assertEqual(self.storage(page), before)

    def test_an_agent_link_shows_text_without_problems_signed_with_the_saved_name(self):
        link = self.sender_link()
        subject = self.page.locator('#subject').input_value()
        body = self.page.locator('#body').input_value()
        text = self.machine_view(self.new_page({'name': 'Receiver Person'}), self.agent_link(link, 'text'))
        self.assertEqual(text, '\n'.join([
            'To: ' + self.page.locator('#emailSupport').input_value(), 'Subject: ' + subject, '',
            body.replace('Sender Person', 'Receiver Person'),
        ]))

    def test_an_agent_link_of_a_draft_without_recipients_is_incomplete(self):
        self.sender_link()
        for checkbox in ['sendSupport', 'sendJeff', 'sendCustom']:
            self.page.locator(f'#{checkbox}').set_checked(False)
        self.address_link(self.page, lambda decoded: decoded['state'].get('email', {}).get('to') == [])
        output = json.loads(self.machine_view(self.new_page({'name': 'Receiver Person'}), self.agent_link(self.page.evaluate('location.href'))))
        self.assertEqual((output['to'], output['complete'], output['problems']), ([], False, ['No recipient is selected.']))

    def test_an_agent_link_shows_text_with_its_problems_and_keeps_the_name_placeholder_without_a_saved_name(self):
        self.sender_link()
        self.page.locator('#date').fill('')
        decoded = self.address_link(self.page, lambda decoded: decoded['state']['fields'].get('date') == '')
        subject = self.page.locator('#subject').input_value()
        self.assertEqual(decoded['state']['email']['body'], 'Hello.\n\nThank you,\n{{name}}')
        text = self.machine_view(self.new_page(), self.agent_link(self.page.evaluate('location.href'), 'text'))
        self.assertEqual(text, '\n'.join([
            'Problems:', '- Required field “date” is empty.',
            'To: ' + self.page.locator('#emailSupport').input_value(), 'Subject: ' + subject, '',
            'Hello.\n\nThank you,\n{{name}}',
        ]))

    def test_an_agent_link_warns_when_its_stored_email_differs_from_the_current_template_but_not_for_manual_edits(self):
        builtin = self.page.evaluate('FLEX_CLAIMER_DATA.templates.custom')
        state = {
            'template': {'key': 'custom', 'builtin': self.page.evaluate('t => FlexShareLink.fingerprint(t.subject, t.body)', builtin)},
            'fields': {'date': '2026-10-01'},
            'email': {'to': ['friend@example.com'], 'subject': 'Old subject', 'body': 'Old body'},
        }
        output = json.loads(self.machine_view(self.new_page(), self.agent_link(self.make_link(state))))
        self.assertEqual((output['subject'], output['body'], output['complete']), ('Old subject', 'Old body', True))
        self.assertEqual(output['problems'], ['The stored email differs from what the current template generates.'])
        state['edits'] = {'subject': 'Edited subject', 'body': 'Edited body'}
        output = json.loads(self.machine_view(self.new_page(), self.agent_link(self.make_link(state))))
        self.assertEqual(output['problems'], [])

    def test_an_agent_link_without_a_template_uses_the_built_in_template_of_the_first_type_over_a_stored_replacement(self):
        first = self.new_page()
        first.goto(URL)
        replacement = {'subject': 'Saved {{date}}', 'body': 'Saved body'}
        fields = {'date': '2026-10-01'}
        generated = self.page.evaluate('([template, values]) => FlexTemplating.email(template, values, FLEX_CLAIMER_DATA.config.emailText)',
                                       [replacement, {**fields, 'name': ''}])
        link = self.make_link({'fields': fields, 'email': {'to': ['friend@example.com'], **generated}})
        page = self.new_page({'templates': {first.locator('#type').input_value(): replacement}})
        output = json.loads(self.machine_view(page, self.agent_link(link)))
        self.assertIn('The stored email differs from what the current template generates.', output['problems'])

    def test_an_agent_link_without_a_readable_share_link_shows_an_empty_incomplete_email(self):
        page = self.new_page()
        self.assertEqual(json.loads(self.machine_view(page, URL + '?view=json')), {
            'to': [], 'subject': '', 'body': '', 'name': '', 'complete': False,
            'problems': ['The address holds no share link.', 'No recipient is selected.'],
        })
        self.assertEqual(self.machine_view(page, URL + '?view=text#v1.damaged'), '\n'.join([
            'Problems:', '- This link is damaged or incomplete and could not be opened.', '- No recipient is selected.',
            'To: ', 'Subject: ', '', '',
        ]))

    def test_an_agent_link_names_the_parts_of_its_share_link_that_could_not_be_restored(self):
        link = self.make_link({
            'template': {'key': 'removedType', 'builtin': '0123abcd'}, 'fields': {'station': 7},
            'email': {'to': ['friend@example.com'], 'subject': 'Subject', 'body': 'Body'}, 'edits': {'subject': 'Subject', 'body': 'Body'},
        })
        output = json.loads(self.machine_view(self.new_page(), self.agent_link(link)))
        self.assertEqual(output['problems'], ['Some parts of this link could not be restored: template, field “station”'])

    def test_an_agent_link_says_when_the_issue_type_of_its_template_no_longer_exists(self):
        link = self.make_link({
            'template': {'key': 'removedType', 'subject': 'Old {{station}}', 'body': 'Old body'}, 'fields': {'station': 'Main'},
            'email': {'to': ['friend@example.com'], 'subject': 'Old Main', 'body': 'Old body'},
        })
        output = json.loads(self.machine_view(self.new_page(), self.agent_link(link)))
        self.assertIn('The issue type from this link no longer exists. Its template opened as “Other issue”.', output['problems'])

    def test_an_agent_link_does_not_count_a_required_name_as_empty_without_a_saved_name(self):
        self.apply_template('Late block', 'Hello.\n\n{{req:name}}')
        self.page.locator('#name').fill('Sender Person')
        self.page.locator('#name').blur()
        decoded = self.address_link(self.page, lambda decoded: decoded['state'].get('email', {}).get('body') == 'Hello.\n\n{{name}}')
        agent = self.agent_link(self.page.evaluate('location.href'))
        output = json.loads(self.machine_view(self.new_page(), agent))
        self.assertEqual((output['body'], output['complete'], output['problems']), ('Hello.\n\n{{name}}', True, []))
        output = json.loads(self.machine_view(self.new_page({'name': 'Receiver Person'}), agent))
        self.assertEqual((output['body'], output['complete'], output['problems']), ('Hello.\n\nReceiver Person', True, []))

    def test_copy_json_and_text_links_copy_the_current_share_link_with_their_view_without_checking_the_draft(self):
        self.page.evaluate('''Object.defineProperty(navigator, 'clipboard', {
          configurable: true, value: {writeText: async text => {window.testCopied = text;}}
        });''')
        self.page.locator('#body').fill('Manual draft')
        self.page.locator('#date').fill('')
        text_view = '\n'.join([
            'Problems:', '- Required field “date” is empty.',
            'To: ' + self.page.locator('#emailSupport').input_value(), 'Subject: ' + self.page.locator('#subject').input_value(), '',
            'Manual draft',
        ])
        # Each kind: its menu item, the view its link opens, its label and status, and what its machine view shows.
        for action, view, label, status, read_view, opened in [
                ('copyAgentLink', 'json', 'Copy JSON link',
                 'JSON link copied. It contains the data you entered, so share it only with people you trust.',
                 lambda output: json.loads(output)['body'], 'Manual draft'),
                ('copyTextLink', 'text', 'Copy text link',
                 'Text link copied. It contains the data you entered, so share it only with people you trust.',
                 lambda output: output, text_view)]:
            with self.subTest(action=action):
                self.page.evaluate('window.testCopied = undefined')
                self.copy_action(action)
                self.page.wait_for_function('window.testCopied !== undefined')
                copied = self.page.evaluate('window.testCopied')
                self.assertEqual(copied, self.agent_link(self.page.evaluate('location.href'), view))
                self.assertEqual(self.decode_link(copied)['state']['edits']['body'], 'Manual draft')
                self.assertEqual(self.page.locator('#actionStatus').inner_text(), status)
                self.assertEqual(self.page.locator(f'#{action}').text_content(), label)
                self.assertEqual(self.page.locator('#error').inner_text(), '')
                self.assertEqual(read_view(self.machine_view(self.new_page(), copied)), opened)

    # Each kind of short link: the menu item of its long link, its short item, its label and its status for spoo.me.
    SHORT_LINKS = [
        ('share', 'copyShareLink', 'copyShortShareLink', 'Copy short share link', 'Short share link copied.'),
        ('agent', 'copyAgentLink', 'copyShortAgentLink', 'Copy short JSON link', 'Short JSON link copied.'),
        ('text', 'copyTextLink', 'copyShortTextLink', 'Copy short text link', 'Short text link copied.'),
    ]

    # The query of the link of each kind: only its own view.
    QUERIES = {'share': '', 'agent': '?view=json', 'text': '?view=text'}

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

    def copied_by(self, action):
        """Selects a copy menu item that copies a link and returns the text it put on the clipboard."""
        self.page.evaluate('window.testCopied = undefined')
        self.copy_action(action)
        self.page.wait_for_function('window.testCopied !== undefined')
        return self.page.evaluate('window.testCopied')

    def test_each_short_copy_sends_the_long_link_of_its_kind_to_spoo_and_copies_the_short_link_it_returns(self):
        self.stub_clipboard()
        self.page.locator('#body').fill('Manual draft')
        for kind, long_action, short_action, label, copied in self.SHORT_LINKS:
            with self.subTest(kind=kind):
                long_link = self.copied_by(long_action)
                fake = FakeShorteners(self.page, {'spoo.me': (200, {'short_url': f'https://spoo.me/{kind}'})})
                self.outside_requests.clear()
                before = int(time.time())
                short_link = self.copied_by(short_action)
                after = int(time.time())
                self.assertEqual(short_link, f'https://spoo.me/{kind}')
                self.assertEqual(self.page.locator(f'#{short_action}').text_content(), label)
                self.assertEqual([(request['method'], request['url']) for request in fake.requests],
                                 [('POST', 'https://spoo.me/api/v1/shorten')])
                self.assertEqual(self.outside_requests, [('POST', 'https://spoo.me/api/v1/shorten')])
                sent = json.loads(fake.requests[0]['body'])
                self.assertEqual(sorted(sent), ['expire_after', 'long_url'])
                self.assertEqual(sent['long_url'], long_link)
                self.assertEqual(long_link, URL + self.QUERIES[kind] + self.page.evaluate('location.hash'))
                self.assertTrue(before + 30 * 86400 - 60 <= sent['expire_after'] <= after + 30 * 86400 + 60)
                self.assertEqual(self.page.locator('#actionStatus').inner_text(),
                                 f'{copied} The data you entered was sent to the link shortener spoo.me. The link expires in 30 days.')
                self.assertEqual(self.page.locator('#error').inner_text(), '')

    def test_a_short_copy_falls_back_to_is_gd_when_spoo_fails_and_asks_no_other_shortener(self):
        self.stub_clipboard()
        self.page.locator('#body').fill('Manual draft')
        spoo_error = (429, {'error': 'Rate limit exceeded', 'code': 'RATE_LIMIT'})
        for kind, long_action, short_action, label, copied in self.SHORT_LINKS:
            with self.subTest(kind=kind):
                long_link = self.copied_by(long_action)
                fake = FakeShorteners(self.page, {'spoo.me': spoo_error, 'is.gd': (200, {'shorturl': f'https://is.gd/{kind}'})})
                self.outside_requests.clear()
                self.assertEqual(self.copied_by(short_action), f'https://is.gd/{kind}')
                self.assertEqual([(request['host'], request['method']) for request in fake.requests],
                                 [('spoo.me', 'POST'), ('is.gd', 'GET')])
                self.assertEqual([url for _, url in self.outside_requests if 'v.gd' in url], [])
                self.assertEqual(len(self.outside_requests), 2)
                query = urlsplit(fake.requests[1]['url']).query
                # The long link travels as one URL-encoded parameter: its # and ? are escaped and no & of it splits the query.
                self.assertEqual(parse_qs(query), {'format': ['json'], 'url': [long_link]})
                self.assertEqual(query.count('&'), 1)
                self.assertIn('%23', query)
                self.assertNotIn('#', query)
                self.assertEqual(self.page.locator('#actionStatus').inner_text(),
                                 f'{copied} The data you entered was sent to the link shortener is.gd. '
                                 'The link never expires and cannot be deleted.')

    def test_a_short_copy_falls_back_to_v_gd_when_spoo_and_is_gd_fail_and_tells_that_the_link_never_expires(self):
        self.stub_clipboard()
        self.page.locator('#body').fill('Manual draft')
        fake = FakeShorteners(self.page, {
            'spoo.me': (429, {'error': 'Rate limit exceeded', 'code': 'RATE_LIMIT'}),
            'is.gd': (400, {'errorcode': 3, 'errormessage': 'Please try again later'}),
            'v.gd': (200, {'shorturl': 'https://v.gd/Ab1'})})
        self.assertEqual(self.copied_by('copyShortShareLink'), 'https://v.gd/Ab1')
        self.assertEqual([request['host'] for request in fake.requests], ['spoo.me', 'is.gd', 'v.gd'])
        self.assertEqual(self.page.locator('#actionStatus').inner_text(),
                         'Short share link copied. The data you entered was sent to the link shortener v.gd. '
                         'The link never expires and cannot be deleted.')

    def test_a_short_copy_names_every_reason_and_copies_nothing_when_all_shorteners_fail(self):
        self.stub_clipboard()
        self.page.locator('#body').fill('Manual draft')
        dialogs = []
        self.page.on('dialog', lambda dialog: dialogs.append(dialog.message))
        reasons = ('No short link was made, so nothing was copied: spoo.me: the service refused the link: Rate limit exceeded; '
                   'is.gd: the service refused the link: Please try again later; '
                   'v.gd: the service answered with HTTP error 503')
        for kind, long_action, short_action, label, copied in self.SHORT_LINKS:
            with self.subTest(kind=kind):
                FakeShorteners(self.page, {
                    'spoo.me': (429, {'error': 'Rate limit exceeded', 'code': 'RATE_LIMIT'}),
                    'is.gd': (400, {'errorcode': 3, 'errormessage': 'Please try again later'}),
                    'v.gd': (503, {})})
                self.page.evaluate('window.testCopied = undefined')
                self.copy_action(short_action)
                expect(self.page.locator('#actionStatus')).to_have_text(reasons)
                self.assertIsNone(self.page.evaluate('window.testCopied'))
                self.assertEqual(dialogs, [])
                self.assertEqual(self.page.locator('#error').inner_text(), '')
                # The long link of the same kind can still be copied.
                self.assertEqual(self.copied_by(long_action), URL + self.QUERIES[kind] + self.page.evaluate('location.hash'))

    def test_a_short_copy_starts_writing_the_clipboard_in_the_click_before_the_shortener_answers(self):
        self.stub_clipboard_items()
        fake = FakeShorteners(self.page, {'spoo.me': (200, {'short_url': 'https://spoo.me/Ab1'})}, hold=['spoo.me'])
        self.page.evaluate('window.testCopied = undefined')
        self.copy_action('copyShortShareLink')
        fake.wait_until_held()
        self.assertEqual(self.page.evaluate('window.testClipboardCalls'), [{'method': 'write', 'active': True}])
        self.assertIsNone(self.page.evaluate('window.testCopied'))
        fake.release()
        self.page.wait_for_function('window.testCopied !== undefined')
        self.assertEqual(self.page.evaluate('window.testCopied'), 'https://spoo.me/Ab1')
        self.assertEqual([call['method'] for call in self.page.evaluate('window.testClipboardCalls')], ['write'])
        expect(self.page.locator('#actionStatus')).to_have_text(
            'Short share link copied. The data you entered was sent to the link shortener spoo.me. The link expires in 30 days.')

    def test_a_short_copy_that_made_no_short_link_leaves_the_pending_clipboard_write_rejected_and_copies_nothing(self):
        self.stub_clipboard_items()
        dialogs = []
        self.page.on('dialog', lambda dialog: dialogs.append(dialog.message))
        FakeShorteners(self.page, {'spoo.me': (503, {}), 'is.gd': (503, {}), 'v.gd': (503, {})})
        self.page.evaluate('window.testCopied = undefined')
        self.copy_action('copyShortShareLink')
        expect(self.page.locator('#actionStatus')).to_have_text(
            'No short link was made, so nothing was copied: spoo.me: the service answered with HTTP error 503; '
            'is.gd: the service answered with HTTP error 503; v.gd: the service answered with HTTP error 503')
        self.assertEqual([call['method'] for call in self.page.evaluate('window.testClipboardCalls')], ['write'])
        self.assertIsNone(self.page.evaluate('window.testCopied'))
        self.assertEqual(dialogs, [])

    def test_a_short_copy_writes_the_text_when_the_clipboard_refuses_the_pending_write_but_a_short_link_was_made(self):
        self.stub_clipboard_items(refuses_write=True)
        FakeShorteners(self.page, {'spoo.me': (200, {'short_url': 'https://spoo.me/Ab1'})})
        self.page.evaluate('window.testCopied = undefined')
        self.copy_action('copyShortShareLink')
        self.page.wait_for_function('window.testCopied !== undefined')
        self.assertEqual(self.page.evaluate('window.testCopied'), 'https://spoo.me/Ab1')
        self.assertEqual([call['method'] for call in self.page.evaluate('window.testClipboardCalls')], ['write', 'writeText'])
        expect(self.page.locator('#actionStatus')).to_have_text(
            'Short share link copied. The data you entered was sent to the link shortener spoo.me. The link expires in 30 days.')

    def test_a_short_copy_shows_that_it_is_waiting_until_a_shortener_answers(self):
        self.stub_clipboard()
        fake = FakeShorteners(self.page, {'spoo.me': (200, {'short_url': 'https://spoo.me/Ab1'})}, hold=['spoo.me'])
        self.page.evaluate('window.testCopied = undefined')
        self.copy_action('copyShortShareLink')
        expect(self.page.locator('#actionStatus')).to_have_text('Making a short link…')
        fake.wait_until_held()
        self.assertEqual(self.page.locator('#actionStatus').inner_text(), 'Making a short link…')
        self.assertIsNone(self.page.evaluate('window.testCopied'))
        fake.release()
        self.page.wait_for_function('window.testCopied !== undefined')
        expect(self.page.locator('#actionStatus')).to_have_text(
            'Short share link copied. The data you entered was sent to the link shortener spoo.me. The link expires in 30 days.')

    def test_a_repeated_short_copy_of_an_unchanged_draft_makes_no_new_request_but_an_edited_draft_does(self):
        self.stub_clipboard()
        self.page.locator('#body').fill('Manual draft')
        fake = FakeShorteners(self.page, {'spoo.me': (200, {'short_url': 'https://spoo.me/first'})})
        self.assertEqual(self.copied_by('copyShortShareLink'), 'https://spoo.me/first')
        self.assertEqual(self.copied_by('copyShortShareLink'), 'https://spoo.me/first')
        self.assertEqual(len(fake.requests), 1)
        self.assertEqual(self.page.locator('#actionStatus').inner_text(),
                         'Short share link copied. The data you entered was sent to the link shortener spoo.me. The link expires in 30 days.')
        self.page.locator('#body').fill('Edited draft')
        fake = FakeShorteners(self.page, {'spoo.me': (200, {'short_url': 'https://spoo.me/second'})})
        self.assertEqual(self.copied_by('copyShortShareLink'), 'https://spoo.me/second')
        self.assertEqual(len(fake.requests), 1)
        self.assertEqual(self.copied_by('copyShortShareLink'), 'https://spoo.me/second')
        self.assertEqual(len(fake.requests), 1)

    def test_a_short_copy_changes_neither_local_nor_session_storage(self):
        self.stub_clipboard()
        self.page.locator('#body').fill('Manual draft')
        self.page.locator('#language').select_option('en')
        FakeShorteners(self.page, {'spoo.me': (200, {'short_url': 'https://spoo.me/Ab1'})})
        snapshot = lambda: self.page.evaluate('({local: {...localStorage}, session: {...sessionStorage}})')
        before = snapshot()
        self.assertIn(STORAGE_KEY, before['local'])
        for _, _, short_action, _, _ in self.SHORT_LINKS:
            with self.subTest(action=short_action):
                self.assertEqual(self.copied_by(short_action), 'https://spoo.me/Ab1')
                self.assertEqual(snapshot(), before)

    def test_the_long_link_items_make_no_outside_request(self):
        self.stub_clipboard()
        for action in ['copyShareLink', 'copyAgentLink', 'copyTextLink']:
            with self.subTest(action=action):
                self.copied_by(action)
                self.assertEqual(self.outside_requests, [])

    def test_short_copies_are_translated_into_russian_and_their_status_follows_a_language_switch(self):
        self.stub_clipboard()
        self.page.locator('#language').select_option('ru')
        # Each kind: its Russian label and its Russian status after a copy through spoo.me.
        for kind, long_action, short_action, label, copied in self.SHORT_LINKS:
            russian_label, russian_copied = {
                'share': ('Копировать короткую ссылку', 'Короткая ссылка скопирована.'),
                'agent': ('Копировать короткую ссылку JSON', 'Короткая ссылка JSON скопирована.'),
                'text': ('Копировать короткую ссылку на текст', 'Короткая ссылка на текст скопирована.')}[kind]
            with self.subTest(kind=kind):
                FakeShorteners(self.page, {'spoo.me': (200, {'short_url': f'https://spoo.me/{kind}'})})
                self.page.locator('#copyMenu > summary').click()
                if short_action in self.COPY_MORE_ITEMS:
                    self.page.locator('#copyMore').click()
                self.assertEqual(self.page.locator(f'#{short_action}').inner_text(), russian_label)
                self.page.locator(f'#{short_action}').click()
                expect(self.page.locator('#actionStatus')).to_have_text(
                    f'{russian_copied} Введённые тобой данные отправлены сервису сокращения ссылок spoo.me. '
                    'Ссылка перестанет работать через 30 дн.')
        # A switch back to English translates the status of the last copy again, and a status of is.gd names no lifetime.
        self.page.locator('#language').select_option('en')
        expect(self.page.locator('#actionStatus')).to_have_text(
            'Short text link copied. The data you entered was sent to the link shortener spoo.me. The link expires in 30 days.')
        self.page.locator('#language').select_option('ru')
        FakeShorteners(self.page, {'spoo.me': (500, {}), 'is.gd': (200, {'shorturl': 'https://is.gd/R709K6'})})
        self.page.locator('#body').fill('Edited draft')
        self.copy_action('copyShortShareLink')
        expect(self.page.locator('#actionStatus')).to_have_text(
            'Короткая ссылка скопирована. Введённые тобой данные отправлены сервису сокращения ссылок is.gd. '
            'Срок у ссылки не ограничен, удалить её нельзя.')

    def test_the_waiting_and_failure_statuses_of_a_short_copy_are_translated_and_follow_a_language_switch(self):
        self.stub_clipboard()
        self.page.locator('#body').fill('Manual draft')
        fake = FakeShorteners(self.page, {'spoo.me': (200, {'short_url': 'https://spoo.me/Ab1'})}, hold=['spoo.me'])
        self.page.locator('#language').select_option('ru')
        self.copy_action('copyShortShareLink')
        fake.wait_until_held()
        expect(self.page.locator('#actionStatus')).to_have_text('Создаю короткую ссылку…')
        self.page.locator('#language').select_option('en')
        expect(self.page.locator('#actionStatus')).to_have_text('Making a short link…')
        fake.release()
        expect(self.page.locator('#actionStatus')).to_have_text(
            'Short share link copied. The data you entered was sent to the link shortener spoo.me. The link expires in 30 days.')
        FakeShorteners(self.page, {
            'spoo.me': (429, {'error': 'Rate limit exceeded', 'code': 'RATE_LIMIT'}),
            'is.gd': (400, {'errorcode': 3, 'errormessage': 'Please try again later'}),
            'v.gd': (503, {})})
        self.page.locator('#body').fill('Edited draft')
        self.page.evaluate('window.testCopied = undefined')
        self.copy_action('copyShortTextLink')
        expect(self.page.locator('#actionStatus')).to_have_text(
            'No short link was made, so nothing was copied: spoo.me: the service refused the link: Rate limit exceeded; '
            'is.gd: the service refused the link: Please try again later; v.gd: the service answered with HTTP error 503')
        self.page.locator('#language').select_option('ru')
        expect(self.page.locator('#actionStatus')).to_have_text(
            'Короткая ссылка не создана, поэтому ничего не скопировано: spoo.me: сервис отклонил ссылку: Rate limit exceeded; '
            'is.gd: сервис отклонил ссылку: Please try again later; v.gd: сервис ответил ошибкой HTTP 503')
        self.assertIsNone(self.page.evaluate('window.testCopied'))

    def test_a_short_copy_offers_the_short_link_in_a_dialog_when_both_clipboard_methods_fail(self):
        self.page.locator('#language').select_option('ru')
        for kind, long_action, short_action, label, copied in self.SHORT_LINKS:
            with self.subTest(kind=kind):
                FakeShorteners(self.page, {'spoo.me': (200, {'short_url': f'https://spoo.me/{kind}'})})
                self.page.evaluate('''Object.defineProperty(navigator, 'clipboard', {configurable: true, value: undefined});
                document.execCommand = () => false;
                window.testPromptText = undefined;
                window.prompt = (message, text) => {window.testPromptMessage = message; window.testPromptText = text; return null;};''')
                self.copy_action(short_action)
                self.page.wait_for_function('window.testPromptText !== undefined')
                self.assertEqual(self.page.evaluate('window.testPromptText'), f'https://spoo.me/{kind}')
                self.assertEqual(self.page.evaluate('window.testPromptMessage'), 'Скопируй ссылку с помощью Ctrl/Cmd+C:')
                expect(self.page.locator('#actionStatus')).to_have_text(
                    'Автоматическое копирование недоступно. Скопируй ссылку из диалога. '
                    'Введённые тобой данные отправлены сервису сокращения ссылок spoo.me. Ссылка перестанет работать через 30 дн.')
        self.page.locator('#language').select_option('en')
        expect(self.page.locator('#actionStatus')).to_have_text(
            'Automatic copying is unavailable. Copy the link from the dialog. '
            'The data you entered was sent to the link shortener spoo.me. The link expires in 30 days.')

    def test_copy_json_and_text_links_offer_the_link_in_russian_when_both_clipboard_methods_fail(self):
        self.page.locator('#language').select_option('ru')
        # Each kind: its menu item, the view its link opens, and its Russian label and status.
        for action, view, label, status in [
                ('copyAgentLink', 'json', 'Копировать ссылку JSON',
                 'Ссылка JSON скопирована. В ней есть введённые тобой данные, поэтому делись ею только с теми, кому доверяешь.'),
                ('copyTextLink', 'text', 'Копировать ссылку на текст',
                 'Ссылка на текст скопирована. В ней есть введённые тобой данные, поэтому делись ею только с теми, кому доверяешь.')]:
            with self.subTest(action=action):
                self.page.evaluate('''Object.defineProperty(navigator, 'clipboard', {configurable: true, value: undefined});
                document.execCommand = () => false;
                window.testPromptText = undefined;
                window.prompt = (message, text) => {window.testPromptMessage = message; window.testPromptText = text; return null;};''')
                self.page.locator('#copyMenu > summary').click()
                self.page.locator('#copyMore').click()
                self.assertEqual(self.page.locator(f'#{action}').inner_text(), label)
                self.page.locator(f'#{action}').click()
                self.page.wait_for_function('window.testPromptText !== undefined')
                self.assertEqual(self.page.evaluate('window.testPromptText'), self.agent_link(self.page.evaluate('location.href'), view))
                self.assertEqual(self.page.evaluate('window.testPromptMessage'), 'Скопируй ссылку с помощью Ctrl/Cmd+C:')
                self.assertEqual(self.page.locator('#actionStatus').inner_text(),
                                 'Автоматическое копирование недоступно. Скопируй ссылку из диалога.')
                self.page.evaluate("Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {writeText: async () => {}}})")
                self.copy_action(action)
                expect(self.page.locator('#actionStatus')).to_have_text(status)

    def test_an_unknown_view_opens_the_form(self):
        page = self.new_page()
        self.open_link(page, self.agent_link(self.make_link({'edits': {'subject': 'Linked subject', 'body': 'Linked body'}}), 'xml'))
        expect(page.locator('#body')).to_have_value('Linked body')
        self.assertEqual(page.locator('#machineView').count(), 0)

    def test_conflicting_defaults_are_rejected_without_changing_the_working_template(self):
        self.apply_template('Day {{weekday "Monday"}}', 'Day {{weekday}}')
        self.page.locator('#templateBody').fill('Day {{weekday "Wednesday"}}')
        self.page.locator('#templateSubject').fill('Day {{weekday "Tuesday"}}')
        self.assertIn('Conflicting default', self.page.locator('#templateStatus').inner_text())
        self.assertEqual(self.custom_field('weekday').input_value(), 'Monday')
        self.page.reload()
        self.choose('custom')
        self.assertEqual(self.custom_field('weekday').input_value(), 'Monday')


if __name__ == '__main__':
    unittest.main(verbosity=2)
