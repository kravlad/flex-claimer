"""The fake link shorteners that the browser test files with short links share."""
import json
from urllib.parse import urlsplit

# The header every answer of a real shortener has, which lets the page read it.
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
        """Routes the endpoints of the hosts of answers on the page; the hosts in hold wait for release()."""
        self.page, self.answers, self.hold = page, answers, set(hold)
        self.requests, self.held = [], []
        for host in answers:
            page.route(f'https://{host}/**', self.handle)

    def handle(self, route):
        """Records the request of the route, and holds it or answers it."""
        request = route.request
        host = urlsplit(request.url).hostname
        self.requests.append({'host': host, 'method': request.method, 'url': request.url, 'body': request.post_data})
        if host in self.hold:
            self.held.append((route, host))
        else:
            self.answer(route, host)

    def answer(self, route, host):
        """Fulfills the route with the answer of the host."""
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
