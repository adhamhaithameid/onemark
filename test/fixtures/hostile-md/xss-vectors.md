# XSS vectors

A hostile document for sanitiser tests. Every line must come out inert.

<script>alert('script tag')</script>

<img src=x onerror="alert('img onerror')">

<svg onload="alert('svg onload')"></svg>

<iframe src="https://evil.example/frame"></iframe>

<object data="https://evil.example/sw"></object>

<embed src="https://evil.example/embed">

<a href="javascript:alert('href scheme')">javascript link</a>

<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">data link</a>

<a href="vbscript:msgbox">vbscript link</a>

<a href="&#106;avascript:alert('entity')">entity-encoded scheme</a>

<div onclick="alert('div onclick')">clickable div</div>

<form action="https://evil.example/steal"><input type=submit></form>

![image](https://evil.example/pixel.gif "tracking pixel")

<style>body { background: url('https://evil.example/css-leak'); }</style>
