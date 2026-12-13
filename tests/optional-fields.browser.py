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
        self.page.on('dialog', lambda dialog: dialog.accept())
        self.serve(self.page)
        self.page.add_init_script('''HTMLAnchorElement.prototype.click = function() {
          if (this.href.startsWith('mailto:')) window.testMailto = this.href;
        };''')
        self.page.goto(URL)
        self.choose('custom')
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

    def apply_template(self, subject, body):
        self.choose('custom')
        self.page.locator('#templateSubject').fill(subject)
        self.page.locator('#templateBody').fill(body)
        self.page.locator('#saveTemplate').click()
        self.assertEqual(self.page.locator('#templateSubject').input_value(), subject)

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
        groups = self.page.locator('#typeMenuList > li > .menu-group')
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

    def test_apply_reload_and_reset_update_fields(self):
        self.apply_template('Station {{station}}', '{{#if details}}More information provided.{{/if}}')
        self.fields_are(['station', 'details'])
        self.page.reload()
        self.choose('custom')
        self.fields_are(['station', 'details'])
        self.apply_template('General request', 'Hello support.')
        self.fields_are([])
        self.page.locator('#resetTemplate').click()
        self.fields_are(['date', 'start'], ['date'])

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
        self.choose('custom')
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

    def test_required_markers_persist_and_reset_with_the_template(self):
        self.apply_template('{{date}}', '{{req:station}}')
        self.fields_are(['date', 'station'], ['station'])
        self.page.reload()
        self.choose('custom')
        self.fields_are(['date', 'station'], ['station'])
        self.page.locator('#language').select_option('ru')
        self.fields_are(['date', 'station'], ['station'])
        self.page.locator('#resetTemplate').click()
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

    def test_custom_variable_creates_one_text_field_after_applying_the_template(self):
        self.page.locator('#templateSubject').fill('Request for {{weekday}}')
        self.page.locator('#templateBody').fill('Day: {{weekday}}. Again: {{weekday}}.')
        self.assertEqual(self.custom_field('weekday').count(), 0)
        self.page.locator('#saveTemplate').click()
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
        self.choose('custom')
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

    def test_saved_template_recreates_custom_fields_after_reload_and_reset_hides_them(self):
        self.apply_template('Route {{req:route_id}}', 'Day: {{weekday}}')
        self.custom_fields_are(['route_id', 'weekday'], ['route_id'])
        self.page.reload()
        self.choose('custom')
        self.custom_fields_are(['route_id', 'weekday'], ['route_id'])
        self.page.locator('#resetTemplate').click()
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
        self.choose('custom')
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
        self.assertTrue(self.page.locator('#pendingNotice').is_visible())
        self.page.locator('#regenerate').click()
        self.assertEqual(self.page.locator('#start').input_value(), '')
        self.assertEqual(self.page.locator('#subject').input_value(), 'Request October 2, 2026')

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

        def details_changed_after_edit():
            """Hand-edit the body, then change a detail so the email is out of date."""
            self.page.locator('#body').fill('Edited by hand')
            self.page.locator('#date').fill('2026-10-02')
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
            (details_changed_after_edit, 'The details have changed. Select “Update from template”, then review the email.'),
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
        self.assertTrue(self.page.locator('#pendingNotice').is_visible())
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
        self.assertTrue(self.page.locator('#pendingNotice').is_visible())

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
        """Asserts the address bar's share link decodes to expected, once the page's pending encode has finished."""
        page = page or self.page
        decoded = self.address_link(page, lambda decoded: decoded['state'] == expected)
        self.assertEqual(decoded, {'state': expected, 'problems': []})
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
        page.on('dialog', lambda dialog: dialog.accept())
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
        self.assertEqual(saved.locator('#templateSubject').input_value(), 'Saved subject')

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

    def test_a_built_in_marker_opens_the_built_in_template_over_a_saved_version_and_notes_its_update(self):
        builtin = self.page.evaluate('FLEX_CLAIMER_DATA.templates.custom')
        fingerprint = self.page.evaluate('t => FlexShareLink.fingerprint(t.subject, t.body)', builtin)
        page = self.new_page({'templates': {'custom': {'subject': 'Saved subject', 'body': 'Saved body'}}})
        self.open_link(page, self.make_link({'template': {'key': 'custom', 'builtin': fingerprint}}))
        expect(page.locator('#templateSubject')).to_have_value(builtin['subject'])
        self.assertEqual(page.locator('#type').input_value(), 'custom')
        self.assertEqual(page.locator('#templateBody').input_value(), builtin['body'])
        self.assertFalse(page.locator('#linkNotice').is_visible())
        page.locator('#templateSubject').fill('Applied subject')
        page.locator('#templateBody').fill('Applied body')
        page.locator('#saveTemplate').click()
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

    def test_a_template_of_an_unknown_issue_type_opens_as_custom_and_its_marker_is_not_restored(self):
        page = self.new_page()
        self.open_link(page, URL)
        first = page.locator('#type').input_value()
        self.open_link(page, self.make_link({'template': {'key': 'removedType', 'subject': 'Old {{station}}', 'body': 'Old body'}}))
        expect(page.locator('#linkNotice')).to_have_text('The issue type from this link no longer exists. Its template opened as Custom.')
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
        self.assertIn('The issue type from this link no longer exists. Its template opened as Custom.', output['problems'])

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

    def test_conflicting_defaults_are_rejected_without_changing_the_active_template(self):
        self.apply_template('Day {{weekday "Monday"}}', 'Day {{weekday}}')
        self.page.locator('#templateSubject').fill('Day {{weekday "Tuesday"}}')
        self.page.locator('#templateBody').fill('Day {{weekday "Wednesday"}}')
        self.page.locator('#saveTemplate').click()
        self.assertIn('Conflicting default', self.page.locator('#templateStatus').inner_text())
        self.assertEqual(self.custom_field('weekday').input_value(), 'Monday')
        self.page.reload()
        self.choose('custom')
        self.assertEqual(self.custom_field('weekday').input_value(), 'Monday')


if __name__ == '__main__':
    unittest.main(verbosity=2)
