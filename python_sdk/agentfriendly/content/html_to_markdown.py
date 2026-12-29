"""
HTML to markdown converter.

Removes page furniture (navigation, banners, scripts), keeps the main content, and converts it
with markdownify. The rules are the same as in the TypeScript SDK.
"""

from __future__ import annotations

import json
import math
import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from textwrap import indent
from urllib.parse import urljoin

from bs4 import BeautifulSoup
from bs4.element import Tag
from markdownify import MarkdownConverter

MAX_HTML_LENGTH = 1_000_000
"""
Longest HTML document the converter accepts, in characters. Conversion blocks the worker, so
larger pages are served as HTML instead.
"""

_NOISE_SELECTORS = (
    "script",
    "style",
    "noscript",
    "template",
    "iframe",
    "object",
    "embed",
    "svg",
    "nav",
    "footer",
    "aside",
    "[role='navigation']",
    "[role='dialog']",
    "[aria-hidden='true']",
    ".sidebar",
    ".navigation",
    ".nav",
    ".ads",
    ".advertisement",
    ".modal",
    ".print-only",
    ".share-buttons",
    ".related-posts",
    ".recommendations",
)
"""Elements that are page furniture by definition or by a specific class name."""

_BROAD_NOISE_SELECTORS = (
    "[class*='cookie']",
    "[id*='cookie']",
    "[class*='consent']",
    "[class*='social']",
)
"""
Substring selectors that usually hit a banner or widget, but sometimes hit a wrapper around
the whole page, as in ``<div id="app" class="cookie-consent-open">``.
"""


@dataclass(frozen=True)
class MarkdownConversionResult:
    markdown: str
    """The document, including front matter if the page has a title or description."""

    title: str
    """Title of the page, or an empty string."""

    estimated_tokens: int
    """Estimated token count, sent as ``x-markdown-tokens``."""


def estimate_token_count(text: str) -> int:
    """Estimate the token count of a text, at about 4 characters per token."""
    return math.ceil(len(text) / 4)


def html_to_markdown(
    html: str, page_url: str, additional_strip_selectors: Iterable[str] = ()
) -> MarkdownConversionResult:
    """
    Convert an HTML page to markdown.

    :param page_url: Absolute URL of the page, used to make links absolute
    :param additional_strip_selectors: Extra CSS selectors to remove before converting
    :raises ValueError: If the document is longer than ``MAX_HTML_LENGTH``
    """
    if len(html) > MAX_HTML_LENGTH:
        raise ValueError(f"HTML document is longer than {MAX_HTML_LENGTH} characters")

    document = BeautifulSoup(html, "html.parser")
    title = _page_title(document)
    description_element = document.select_one("meta[name='description']")
    description = str(description_element.get("content", "")) if description_element else ""

    _remove_noise(document, additional_strip_selectors)
    _make_links_absolute(document, page_url)
    _number_list_items(document)

    content = document.find("main") or _only_article(document) or document.body or document
    body = _MARKDOWN_CONVERTER.convert_soup(content).strip()
    markdown = f"{_front_matter({'title': title, 'description': description.strip()})}{body}\n"
    return MarkdownConversionResult(markdown, title, estimate_token_count(markdown))


def _page_title(document: BeautifulSoup) -> str:
    """The title of the page itself. An inline SVG can have a <title> element as well."""
    for element in document.find_all("title"):
        if element.find_parent("svg") is None:
            return element.get_text().strip()
    return ""


def _remove_noise(document: BeautifulSoup, additional_selectors: Iterable[str]) -> None:
    _remove_unless_it_holds(document, _NOISE_SELECTORS, ("main",))
    _remove_unless_it_holds(document, _BROAD_NOISE_SELECTORS, ("main", "article", "h1"))
    # The site owner chose these for this site, so they apply without exceptions.
    for selector in additional_selectors:
        for element in document.select(selector):
            element.decompose()


def _remove_unless_it_holds(
    document: BeautifulSoup, selectors: Iterable[str], content_tags: tuple[str, ...]
) -> None:
    """Remove matching elements, except the page itself and elements that hold its content."""
    for element in document.select(", ".join(selectors)):
        if element.decomposed:
            continue  # It was inside an element that has just been removed.
        is_content = element.name in ("html", "body", *content_tags)
        if not is_content and element.find(content_tags) is None:
            element.decompose()


def _make_links_absolute(document: BeautifulSoup, page_url: str) -> None:
    """Agents read the text away from the page, where a relative link leads nowhere."""
    base_element = document.select_one("base[href]")
    base_url = _resolve(page_url, str(base_element["href"])) if base_element else page_url
    for tag_name, attribute in (("a", "href"), ("img", "src")):
        for element in document.find_all(tag_name, attrs={attribute: True}):
            element[attribute] = _resolve(base_url, str(element[attribute]))


def _number_list_items(document: BeautifulSoup) -> None:
    """Write the number of each item of an ordered list into its "value" attribute."""
    for ordered_list in document.find_all("ol"):
        start = str(ordered_list.get("start", ""))
        first_number = int(start) if start.isdecimal() else 1
        items = ordered_list.find_all("li", recursive=False)
        for number, item in enumerate(items, first_number):
            item["value"] = str(number)


def _resolve(base_url: str, url: str) -> str:
    try:
        return urljoin(base_url, url)
    except ValueError:
        return url  # Not a valid URL, such as "http://[". Leave it as it is.


def _only_article(document: BeautifulSoup) -> Tag | None:
    """The article, if there is exactly one. A list page has many, and all of them matter."""
    articles = document.find_all("article")
    return articles[0] if len(articles) == 1 else None


def _front_matter(fields: Mapping[str, str]) -> str:
    """YAML front matter with the fields that have a value. JSON strings are valid YAML."""
    lines = [
        f"{name}: {json.dumps(value, ensure_ascii=False)}"
        for name, value in fields.items()
        if value
    ]
    return "---\n" + "\n".join(lines) + "\n---\n\n" if lines else ""


class _MarkdownConverter(MarkdownConverter):  # type: ignore[misc]
    """Markdownify, with corrections for code blocks, tables and long lists."""

    def convert_pre(self, element: Tag, text: str, parent_tags: set[str]) -> str:
        # The fence has to be longer than any run of backticks in the code itself.
        longest_run = max((len(run) for run in re.findall(r"`+", text)), default=0)
        fence = "`" * max(3, longest_run + 1)
        code = text.strip("\n")
        return f"\n\n{fence}{_code_language(element)}\n{code}\n{fence}\n\n"

    def convert_li(self, element: Tag, text: str, parent_tags: set[str]) -> str:
        # Markdownify counts the items before each item, which takes minutes for a long list.
        is_ordered = element.parent is not None and element.parent.name == "ol"
        marker = f"{element.get('value', '1')}. " if is_ordered else "- "
        return f"{marker}{indent(text.strip(), ' ' * len(marker)).lstrip()}\n"

    def convert_td(self, element: Tag, text: str, parent_tags: set[str]) -> str:
        cell: str = super().convert_td(  # type: ignore[misc]
            element, text.replace("|", r"\|"), parent_tags
        )
        return cell

    def convert_th(self, element: Tag, text: str, parent_tags: set[str]) -> str:
        cell: str = super().convert_th(  # type: ignore[misc]
            element, text.replace("|", r"\|"), parent_tags
        )
        return cell


def _code_language(preformatted: Tag) -> str:
    """The language that syntax highlighters mark as <code class="language-python">."""
    code = preformatted.find("code")
    class_names = code.get_attribute_list("class") if isinstance(code, Tag) else []
    for class_name in class_names:
        if class_name and class_name.startswith("language-"):
            return class_name.removeprefix("language-")
    return ""


_MARKDOWN_CONVERTER = _MarkdownConverter(
    heading_style="atx", bullets="-", autolinks=False, table_infer_header=True
)
