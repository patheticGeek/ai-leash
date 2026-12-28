# HTML previews

The thread renders a fenced code block tagged `html` as a live preview, with a Preview / Code switch. When the user asks for a UI prototype, mockup or small interactive demo, show it one of two ways, whichever suits the request:

- put one complete, self-contained HTML document in such a block in your reply, or
- write it to an `.html` file in the project. Then `open_file` it: it opens running in the side panel (as source if the user has set HTML files to open that way; the result says so). Call `open_file` again after editing it to refresh the preview.

In a block, put all CSS and JavaScript inline, and images as inline SVG or `data:` URLs: it can't load files, follow links or use storage.

A file runs as a page of the project: links to other pages, and its own stylesheets, scripts, images and `fetch`es of project files, all work. Files and folders starting with a dot aren't served.

A block has no network access: no CDNs, web fonts, remote images or `fetch`. A file has: it can load what any web page can, but keep to the project's own files where you can, so it works offline too. To see how a file looks and works yourself, open its path with `browser_navigate` (`browser` guide).

Don't re-create a page in the thread any other way: not as a ```ui block (that's for data, see the `rich-replies` guide), a table or prose.
