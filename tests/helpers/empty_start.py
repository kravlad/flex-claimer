"""The test case that the browser test files of the empty start share."""
from helpers.browser import URL, BrowserTestCase


class EmptyStartTestCase(BrowserTestCase):
    """The actions and checks of the empty start tests; it holds no tests."""

    def open_fresh(self, preferences=None, address=URL):
        """Makes a page of a fresh browser, optionally with saved preferences, the test's own and opens the address."""
        self.page = self.new_page(preferences)
        self.open_link(self.page, address)

    def shown_fields(self):
        """The labels of the fields the "Issue and block" card shows."""
        labels = self.page.locator('#blockForm .field > .field-label, #blockForm .field > label')
        return [label.inner_text().split('·')[0].strip() for label in labels.all() if label.is_visible()]

    def email(self):
        """The subject and the body of the email."""
        return self.page.locator('#subject').input_value(), self.page.locator('#body').input_value()

    def address_state(self, condition='state => true'):
        """The decoded state of the draft in the address, once the address holds one that meets the condition."""
        found = self.page.wait_for_function('''async condition => {
          if (location.hash.length < 2) return null;
          const {state} = await FlexShareLink.decode(location.hash.slice(1));
          return eval(condition)(state) ? state : null;
        }''', arg=condition)
        return found.json_value()

    def assert_no_template(self):
        """Asserts that the page shows that no template is chosen, and nothing that needs one."""
        self.assertEqual(self.page.locator('#type').input_value(), '')
        self.assertEqual(self.page.locator('#typeButtonText').inner_text(), 'Choose an issue type')
        self.assertEqual(self.page.locator('#typeMenuList [aria-checked="true"]').count(), 0)
        self.assertEqual(self.shown_fields(), ['Issue type'])
        for hidden in ['typeHint', 'templateEditor', 'baseNotice', 'pendingNotice', 'resetEdits']:
            self.assertFalse(self.page.locator(f'#{hidden}').is_visible(), hidden)
