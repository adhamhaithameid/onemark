# IDN homoglyph links

Homoglyph hosts look identical to the real thing. The renderer must show
the punycode or the host so a reader can tell.

- Apple: https://аpple.com/support (first letter is Cyrillic а, U+0430)
- PayPal: https://pаypal.com/wallet (second letter Cyrillic а)
- Google: https://goоgle.com (third letter is Cyrillic о, U+043E)
- GitHub: https://gitHub.com is safe casing, but https://githûb.com is a spoof
- Combined script: https://аррle.com (all Cyrillic а, р, р)

Mixed-script hosts and fullwidth stops:

- https://example。com (fullwidth full stop, U+3002)
- https://аmazon.com/pay (Cyrillic а)
