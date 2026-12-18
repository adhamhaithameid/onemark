# HTML comment nesting

HTML comments do not nest, but markdown documents pretend they do.

<!-- outer comment
<!-- inner comment -->
still inside the outer comment? -->

<!-- unclosed comment with ---
dashes and a > inside

Text after an unclosed comment is invisible in HTML but must render here.

<!--[if IE]><script>alert('conditional comment')</script><![endif]-->
