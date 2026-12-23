"""Browser checks of the Google Translate links of the email and the details: their addresses, what they follow, when
they are inactive and how they open; build dist/index.html before running this file."""
import unittest
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect

from helpers.empty_start import EmptyStartTestCase


class TranslationLinksTestCase(EmptyStartTestCase):
    """The actions the tests of the links share; it holds no tests."""

    def open_own(self, preferences=None, subject='Block issue', body='What happened: {{details}}\nThank you, {{name}}'):
        """Opens a fresh page and chooses a stored own template with the text, whose fields the page then shows."""
        self.open_fresh({'ownTemplates': [self.own_template(1, 'Mine', subject, body)], **(preferences or {})})
        self.choose(f'own:{1:016x}')

    def link(self, name):
        """The Google Translate link of the email ('email') or of the details ('details')."""
        return self.page.locator(f'#{name}GoogleLink')

    def handed(self, name):
        """What the link hands to Google Translate, as (source language, target language, text)."""
        address = urlsplit(self.link(name).get_attribute('href'))
        self.assertEqual((address.scheme, address.netloc, address.path), ('https', 'translate.google.com', '/'))
        query = parse_qs(address.query, keep_blank_values=True)
        self.assertEqual(query['op'], ['translate'])
        return query['sl'][0], query['tl'][0], query['text'][0]


class TranslationLinkAddressTests(TranslationLinksTestCase):
    """What the links hand to Google Translate."""

    def test_the_email_link_carries_the_subject_an_empty_line_and_the_body(self):
        """The email goes from English to the translation language."""
        self.open_fresh()
        self.page.locator('#subject').fill('Late & sorry')
        self.page.locator('#body').fill('Hello,\nI was 100% late.')
        self.assertEqual(self.link('email').inner_text(), 'Open in Google Translate')
        self.assertEqual(self.handed('email'), ('en', 'ru', 'Late & sorry\n\nHello,\nI was 100% late.'))

    def test_the_details_link_carries_the_details_from_the_translation_language_to_english(self):
        """The link shows with the field "What happened" and hands over exactly what the field holds."""
        self.open_own({'translationLanguage': 'uk'})
        self.page.locator('#details').fill('Затримка\n + 20 хв')
        self.assertEqual(self.link('details').inner_text(), 'Open in Google Translate')
        self.assertEqual(self.handed('details'), ('uk', 'en', 'Затримка\n + 20 хв'))
        self.choose('custom')
        self.assertFalse(self.link('details').is_visible())

    def test_the_name_is_dropped_from_the_text_of_both_links(self):
        """The name of the driver never reaches Google: neither from the signature nor from the details."""
        self.open_own({'name': 'Ann Driver'})
        self.page.locator('#details').fill('Ann Driver was late')
        self.assertIn('Ann Driver', self.email()[1])
        self.assertIn('was late', self.handed('email')[2])
        self.assertNotIn('Ann Driver', self.handed('email')[2])
        self.assertEqual(self.handed('details')[2], ' was late')
        self.page.locator('#name').fill('Bob Driver')
        self.assertIn('Bob Driver', self.email()[1])
        self.assertNotIn('Bob Driver', self.handed('email')[2])
        self.assertEqual(self.handed('details')[2], 'Ann Driver was late')


class TranslationLinkStateTests(TranslationLinksTestCase):
    """When the links are active, and what they follow."""

    def assert_active(self, name, active):
        """Asserts that the link opens Google Translate, or that it has no address and says so to screen readers."""
        link = self.link(name)
        self.assertTrue(link.is_visible())
        self.assertEqual(link.get_attribute('href') is not None, active)
        self.assertEqual(link.get_attribute('aria-disabled'), None if active else 'true')
        self.assertEqual(link.get_attribute('role'), 'link')
        self.assertEqual(link.evaluate('element => getComputedStyle(element).opacity < 1'), not active)

    def test_a_link_without_a_text_to_translate_is_inactive(self):
        """Blank text counts as none; a subject or a body alone is enough for the email."""
        self.open_fresh()
        for field in ['subject', 'body']:
            with self.subTest(field):
                self.assert_active('email', False)
                self.page.locator(f'#{field}').fill('Hello')
                self.assert_active('email', True)
                self.page.locator(f'#{field}').fill(' ')
                self.assert_active('email', False)
        self.open_own()
        self.assert_active('details', False)
        self.page.locator('#details').fill('Late')
        self.assert_active('details', True)
        self.page.locator('#details').fill(' \n ')
        self.assert_active('details', False)

    def assert_current(self):
        """Asserts that both links hand over what the page shows now, which must not hold the name."""
        subject, body = self.email()
        self.assertEqual(self.handed('email')[2], f'{subject}\n\n{body}')
        self.assertEqual(self.handed('details')[2], self.page.locator('#details').input_value())

    def test_the_links_follow_every_change_of_the_page(self):
        """A field, a manual edit, another template, "Update from template", a name and the language reach the links."""
        self.open_own()
        self.page.locator('#details').fill('Late, Ann')
        self.assertEqual(self.handed('email')[2], 'Block issue\n\nWhat happened: Late, Ann\nThank you,')
        self.assertEqual(self.handed('details'), ('ru', 'en', 'Late, Ann'))
        self.page.locator('#subject').fill('My subject')
        self.assertEqual(self.handed('email')[2], 'My subject\n\nWhat happened: Late, Ann\nThank you,')
        self.page.locator('#resetEdits').click()
        self.assertEqual(self.handed('email')[2], 'Block issue\n\nWhat happened: Late, Ann\nThank you,')
        self.page.locator('#name').fill('Ann')
        self.assertEqual(self.handed('email')[2], 'Block issue\n\nWhat happened: Late, \nThank you, ')
        self.assertEqual(self.handed('details')[2], 'Late, ')
        self.page.locator('#translationLanguage').select_option('es')
        self.assertEqual(self.handed('email')[:2], ('en', 'es'))
        self.assertEqual(self.handed('details')[:2], ('es', 'en'))
        self.choose('custom')
        self.assertTrue(self.handed('email')[2].startswith('Block review request — '))

    def test_the_links_follow_discarded_template_edits(self):
        """The defaults that "Discard edits" brings back reach the links of an email with manual edits, which stays."""
        own = 'Station {{station "DAX5"}}: {{details "Arrived"}}'
        cases = {
            'an email that follows its fields': lambda: (self.open_own(body=own), self.page.locator('#subject').fill('My subject')),
            'an email of a link without bound values': lambda: self.open_fresh(address=self.make_link(
                {'template': {'key': 'custom', 'subject': 'S', 'body': own}, 'edits': {'subject': 'My subject', 'body': 'Mine'}})),
        }
        for case, enter in cases.items():
            with self.subTest(case):
                enter()
                expect(self.page.locator('#subject')).to_have_value('My subject')
                self.open_editor()
                self.page.locator('#templateBody').fill('Station {{station "DAX6"}}: {{details "Left"}}')
                self.assertEqual(self.handed('details')[2], 'Left')
                self.assert_current()
                self.page.locator('#discardTemplateEdits').click()
                self.assertEqual(self.handed('details')[2], 'Arrived')
                self.assert_current()

    def test_an_unfinished_email_is_handed_over_with_its_variables(self):
        """An email with a problem that keeps it from being sent can still be read in Google Translate."""
        self.open_fresh()
        self.page.locator('#body').fill('I was at {{station}} & {{#if x}}')
        self.assertEqual(self.handed('email')[2], '\n\nI was at {{station}} & {{#if x}}')

    def test_the_links_follow_an_opened_share_link(self):
        """The email and the details of a share link are handed over without a touch of the page, less the reader's name."""
        self.open_fresh({'name': 'Ann Driver'}, self.make_link(
            {'template': {'key': 'custom', 'subject': 'Late', 'body': '{{details}} {{name}}'}, 'fields': {'details': 'Traffic'}}))
        expect(self.page.locator('#body')).to_have_value('Traffic Ann Driver')
        self.assertEqual(self.handed('email')[2], 'Late\n\nTraffic ')
        self.assertEqual(self.handed('details')[2], 'Traffic')

    def test_clear_keeps_the_language_and_makes_the_links_inactive(self):
        """The translation language is no part of the draft, but the texts of both links are."""
        self.open_own({'translationLanguage': 'es'})
        self.page.locator('#details').fill('Late')
        self.page.locator('#clearDraft').click()
        self.assert_no_template()
        self.assert_active('email', False)
        self.assertIsNone(self.link('details').get_attribute('href'))
        self.assertEqual(self.page.locator('#translationLanguage').input_value(), 'es')


class TranslationLinkOpeningTests(TranslationLinksTestCase):
    """What happens when the driver opens a link."""

    def test_a_link_opens_google_translate_in_a_new_tab_and_the_draft_stays(self):
        """Nothing is requested before the tap; the tab gets no Referer and no access to the page."""
        self.open_own()
        self.page.locator('#details').fill('Late')
        self.page.wait_for_function('location.hash.length > 1')
        requests = []

        def answer(route):
            """Answers in place of Google Translate and records the request."""
            requests.append((route.request.url, route.request.headers))
            route.fulfill(body='<title>Fake</title>', content_type='text/html')
        self.page.context.route('https://translate.google.com/**', answer)
        for name in ['email', 'details']:
            with self.subTest(name):
                requests.clear()
                self.assertEqual(self.outside_requests, [])
                email, address = self.email(), self.page.evaluate('location.href')
                with self.page.expect_popup() as popup:
                    self.link(name).click()
                expect(popup.value).to_have_title('Fake')
                self.assertEqual([url for url, _ in requests], [self.link(name).get_attribute('href')])
                self.assertNotIn('referer', requests[0][1])
                self.assertEqual(popup.value.evaluate('[document.referrer, window.opener]'), ['', None])
                self.assertEqual((self.email(), self.page.evaluate('location.href')), (email, address))

    def test_the_russian_page_does_not_overflow_a_narrow_screen(self):
        """At 320 px the pickers, also with the longest language name, and both links fit, and are tall enough to tap."""
        self.open_own({'language': 'ru', 'translationLanguage': 'zh-Hant'})
        self.page.set_viewport_size({'width': 320, 'height': 700})
        self.assertEqual(self.page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth'), 0)
        for name in ['email', 'details']:
            self.assertEqual(self.link(name).inner_text(), 'Открыть в Google Translate')
            self.assertGreaterEqual(self.link(name).bounding_box()['height'], 36)
        label = self.page.locator('label[for="translationLanguage"]')
        self.assertEqual((label.is_visible(), label.inner_text()), (True, 'Язык перевода'))


if __name__ == '__main__':
    unittest.main()
