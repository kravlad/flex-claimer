"""The test case that the browser test files of the details translation share."""
import json

from playwright.sync_api import expect

from helpers.email_translation import UPDATING, EmailTranslationTestCase


class DetailsTranslationTestCase(EmailTranslationTestCase):
    """The actions and checks of the details translation tests; it holds no tests."""

    # Every way to stop a translation is tried at each stage, with a browser that heeds the abort and one that ignores it.
    RUNS = [(stage, ignore) for stage in ['creation', 'translation'] for ignore in [False, True]]

    def open_details(self, details='Опоздал', preferences=None, body='At DAX5: {{details}}. {{name}}', **options):
        """Opens a fresh translating page (see open_translating) on a stored own template, signed by Ann, and fills "What
        happened"."""
        own = {'name': 'Ann', 'ownTemplates': [self.own_template(1, 'Mine', 'Late', body)]}
        self.open_translating({**own, **(preferences or {})}, **options)
        self.choose(f'own:{1:016x}')
        self.field().fill(details)

    def field(self):
        """The field "What happened"."""
        return self.page.locator('#details')

    def details_button(self):
        """The button that translates the details."""
        return self.page.locator('#translateDetails')

    def restore_button(self):
        """The button that brings the original text back."""
        return self.page.locator('#restoreDetails')

    def start(self, stage, ignore=False):
        """Taps the button and waits until the translation is held at the stage: 'creation' or 'translation'. ignore makes
        the browser ignore every abort."""
        self.translator.set(holdCreate=stage == 'creation', holdTranslate=True, ignoreAbort=ignore)
        self.details_button().click()
        self.assert_details_status(UPDATING)
        if stage == 'translation':
            self.page.wait_for_function('testTranslator.held.length > 0')

    def answer(self, stage):
        """Answers what start(stage) held, also when it was aborted since, and gives the page time to use the answer."""
        if stage == 'creation':
            self.translator.finish_create()
        else:
            self.page.evaluate('testTranslator.held.shift().resolve()')
        self.page.wait_for_timeout(100)

    def state_with_details(self, details):
        """Waits until the draft in the address holds the details and returns its decoded state."""
        return self.address_state(f'state => state.fields?.details === {json.dumps(details)}')

    def assert_details_status(self, text):
        """Waits until the status of the details translation is the text."""
        expect(self.page.locator('#detailsTranslationStatus')).to_have_text(text)

    def assert_details(self, text, status=''):
        """Waits until the field holds the text and the status is the given one."""
        expect(self.field()).to_have_value(text)
        self.assert_details_status(status)
