# Email setup for Sign Up and Email Code

Sign Up and Email Code send a 6-digit code by email. The app's verify screen expects
that code, so the Supabase email templates must include `{{ .Token }}`. On Supabase's
free plan you can only edit the templates after you turn on custom SMTP, which means
sending through your own email provider.

Nothing here goes in the app or in `.env`. Everything is set in the Supabase dashboard.

## 1. Pick an email provider

- **Brevo** (free, 300 emails a day): works without owning a domain. You verify one
  sender address, such as your Gmail, and send from it.
- **Resend** (free, 3,000 a month): needs a domain you own, verified with DNS records.
  Without one it only delivers to your own address.

## 2. Get SMTP details from the provider

- Brevo: Settings > SMTP & API > SMTP tab. Host `smtp-relay.brevo.com`, port `587`,
  login shown there, password = an SMTP key you generate. Also add your sender under
  Senders, Domains & Dedicated IPs > Senders and confirm it.
- Resend: add and verify your domain, create an API key. Host `smtp.resend.com`,
  port `465`, user `resend`, password = the API key.

Keep the password or key in the provider and Supabase only. Never paste it into chat,
the repo, or `.env`.

## 3. Turn on custom SMTP in Supabase

Supabase dashboard > your project > Authentication > Emails > SMTP Settings:
enable custom SMTP, fill in host, port, username, password, sender email (the verified
address) and sender name (KrytoCode). Save.

Then Authentication > Rate Limits: raise "emails sent per hour" from the default
(it starts low after enabling SMTP) to something like 30.

## 4. Put the code in the templates

Authentication > Emails > Templates. In both **Confirm signup** and **Magic Link**,
replace the body with something like:

```html
<h2>Your KrytoCode code</h2>
<p>Enter this code in KrytoCode:</p>
<p style="font-size:24px;font-weight:bold;letter-spacing:4px">{{ .Token }}</p>
<p>It expires in one hour.</p>
```

Leave `{{ .ConfirmationURL }}` out, so the email only has the code.

## 5. Check it

Make sure Authentication > Sign In / Providers > Email is enabled and "Confirm email"
is on. In KrytoCode, open Settings > Account, choose Sign Up, and create an account
with a real address. The email should show a 6-digit code that the app accepts.
Then try Email Code with the same address.
