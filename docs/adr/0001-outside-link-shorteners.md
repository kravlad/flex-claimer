# Outside link shorteners for short links

The page stays static, but it may hand a share link or an agent link to an
outside link shortener when the driver asks for a short link. Share links run
to one or two thousand characters, and a static page cannot shorten them alone.
This reverses the "no URL shortener" line of #14 only for that explicit action:
the plain share link still leaves the page without any network call.

## Considered Options

- Own shortener on free hosting: rejected for now; the page would gain a server to run.
- Shorter fragment, no service: cannot make a 1-2 KB email short.
- TinyURL: its API does not allow calls from other origins (CORS).

## Consequences

- What the link carries is stored by the shortener; is.gd and v.gd keep it for good.
- The shortener list and lifetime are settings, so a dead service can be swapped out.
