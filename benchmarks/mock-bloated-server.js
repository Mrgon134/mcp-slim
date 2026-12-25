#!/usr/bin/env node
/**
 * Realistic bloated stdio MCP server used for mcp-slim benchmarks and tests.
 * Schema density is modeled on Firecrawl, Notion, and Playwright MCP catalogs.
 */

import { pathToFileURL } from 'node:url';

const PROTOCOL_VERSION = '2024-11-05';

function str(description, extra = {}) {
  return { type: 'string', description, ...extra };
}
function num(description, extra = {}) {
  return { type: 'number', description, ...extra };
}
function int(description, extra = {}) {
  return { type: 'integer', description, ...extra };
}
function bool(description, extra = {}) {
  return { type: 'boolean', description, ...extra };
}
function arr(description, items, extra = {}) {
  return { type: 'array', description, items, ...extra };
}
function obj(description, properties, extra = {}) {
  return { type: 'object', description, properties, additionalProperties: false, ...extra };
}
function enm(description, values) {
  return { type: 'string', description, enum: values };
}

const viewport = obj('Browser viewport used for rendering and screenshots.', {
  width: int('Viewport width in CSS pixels.', { minimum: 320, maximum: 3840, default: 1280 }),
  height: int('Viewport height in CSS pixels.', { minimum: 240, maximum: 2160, default: 720 }),
  deviceScaleFactor: num('Device pixel ratio.', { minimum: 1, maximum: 3, default: 1 }),
  isMobile: bool('Whether to emulate a mobile viewport and touch events.'),
  hasTouch: bool('Whether the emulated device supports touch.'),
});

const locationBias = obj('Geographic and language bias for fetching and search.', {
  country: str('ISO 3166-1 alpha-2 country code used for proxy geolocation.', { minLength: 2, maxLength: 2 }),
  languages: arr('Accept-Language header values in priority order.', str('BCP 47 language tag.')),
  timezone: str('IANA timezone identifier, for example America/New_York.'),
});

const waitOptions = obj('Wait conditions applied before the tool returns.', {
  waitUntil: enm('Lifecycle event that marks navigation as complete.', [
    'load',
    'domcontentloaded',
    'networkidle',
    'commit',
  ]),
  timeoutMs: int('Maximum wait time in milliseconds.', { minimum: 0, maximum: 120000, default: 30000 }),
  selector: str('Optional CSS selector that must appear before returning.'),
  idleMs: int('Network idle window in milliseconds when waitUntil is networkidle.', { default: 500 }),
});

const scrapeActions = arr(
  'Optional ordered browser actions to run on the page before extraction.',
  obj('A single pre-extraction browser action.', {
    type: enm('Action type.', ['wait', 'click', 'write', 'press', 'scroll', 'screenshot', 'executeJavascript']),
    selector: str('CSS selector targeted by click, write, or scroll actions.'),
    text: str('Text to type when action type is write.'),
    key: str('Key to press when action type is press, for example Enter.'),
    milliseconds: int('Duration for wait actions.'),
    script: str('JavaScript snippet executed in page context when type is executeJavascript.'),
    fullPage: bool('When type is screenshot, capture the full scrollable page.'),
  }),
);

export const TOOLS = [
  {
    name: 'firecrawl_scrape',
    description:
      'Scrape a single URL and return markdown, HTML, links, screenshots, or structured extracts.\nSupports header injection, geo-bias, main-content filtering, and pre-extract browser actions.',
    inputSchema: {
      type: 'object',
      properties: {
        url: str('Absolute HTTP or HTTPS URL to scrape.'),
        formats: arr('Output formats to include in the scrape result.', enm('Scrape format.', [
          'markdown',
          'html',
          'rawHtml',
          'links',
          'screenshot',
          'screenshot@fullPage',
          'extract',
        ])),
        onlyMainContent: bool('Drop headers, nav, footers, and cookie banners before conversion.'),
        includeTags: arr('CSS selectors for nodes that must be kept.', str('CSS selector.')),
        excludeTags: arr('CSS selectors for nodes that must be removed.', str('CSS selector.')),
        headers: { type: 'object', description: 'Custom request headers as a string map.', additionalProperties: { type: 'string' } },
        waitFor: int('Extra delay in milliseconds after load before extraction.', { minimum: 0, maximum: 60000 }),
        timeout: int('Hard timeout in milliseconds for the scrape job.', { minimum: 1000, maximum: 120000 }),
        mobile: bool('Fetch the page with a mobile user agent and viewport.'),
        skipTlsVerification: bool('Ignore TLS certificate errors. Use only on trusted hosts.'),
        removeBase64Images: bool('Strip inline base64 images from markdown output.'),
        location: locationBias,
        actions: scrapeActions,
        extract: obj('Optional structured extraction schema and prompt.', {
          prompt: str('Natural language instruction describing the fields to extract.'),
          schema: { type: 'object', description: 'JSON Schema for the extracted object.', additionalProperties: true },
          systemPrompt: str('Optional system prompt override for the extractor model.'),
        }),
      },
      required: ['url'],
      additionalProperties: false,
    },
  },
  {
    name: 'firecrawl_crawl',
    description:
      'Crawl a website starting from a seed URL, following in-domain links up to a page and depth limit.\nReturns a job id; poll firecrawl_check_crawl_status for progress and page payloads.',
    inputSchema: {
      type: 'object',
      properties: {
        url: str('Seed URL where the crawl begins.'),
        excludePaths: arr('URL path prefixes that must not be crawled.', str('Path prefix.')),
        includePaths: arr('If set, only URLs matching these path prefixes are crawled.', str('Path prefix.')),
        maxDepth: int('Maximum link depth from the seed URL.', { minimum: 0, maximum: 20, default: 2 }),
        limit: int('Maximum number of pages to crawl.', { minimum: 1, maximum: 10000, default: 100 }),
        allowBackwardLinks: bool('Follow links that navigate back toward the seed path.'),
        allowExternalLinks: bool('Follow links that leave the seed hostname.'),
        ignoreSitemap: bool('Skip sitemap discovery and rely on in-page links only.'),
        deduplicateSimilarURLs: bool('Drop URLs that differ only by tracking query parameters.'),
        delay: int('Politeness delay between requests in milliseconds.', { minimum: 0, default: 0 }),
        scrapeOptions: obj('Per-page scrape options applied to every crawled URL.', {
          formats: arr('Formats stored for each crawled page.', str('Format name.')),
          onlyMainContent: bool('Apply main-content filtering on every page.'),
          waitFor: int('Per-page extra wait in milliseconds.'),
        }),
        webhook: obj('Optional webhook notified as pages complete.', {
          url: str('HTTPS endpoint that receives crawl events.'),
          headers: { type: 'object', additionalProperties: { type: 'string' }, description: 'Headers sent with webhook calls.' },
          events: arr('Event names to emit.', enm('Webhook event.', ['started', 'page', 'completed', 'failed'])),
        }),
      },
      required: ['url'],
      additionalProperties: false,
    },
  },
  {
    name: 'firecrawl_check_crawl_status',
    description: 'Return status, progress counters, and completed page payloads for a crawl job id.',
    inputSchema: {
      type: 'object',
      properties: {
        id: str('Crawl job identifier returned by firecrawl_crawl.'),
        includePages: bool('When true, include scraped page payloads in the response.'),
        cursor: str('Pagination cursor for large crawl result sets.'),
        pageSize: int('Number of page payloads to return.', { minimum: 1, maximum: 100, default: 20 }),
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'firecrawl_map',
    description: 'Discover URLs on a site using sitemaps and in-page links without scraping full page bodies.',
    inputSchema: {
      type: 'object',
      properties: {
        url: str('Website URL to map.'),
        search: str('Optional substring filter applied to discovered URLs.'),
        ignoreSitemap: bool('Ignore sitemap.xml and discover URLs from HTML only.'),
        includeSubdomains: bool('Include URLs hosted on subdomains of the seed host.'),
        limit: int('Maximum number of URLs to return.', { minimum: 1, maximum: 5000, default: 500 }),
        timeout: int('Discovery timeout in milliseconds.', { default: 30000 }),
      },
      required: ['url'],
      additionalProperties: false,
    },
  },
  {
    name: 'firecrawl_extract',
    description: 'Extract structured JSON from one or more URLs using a prompt and optional JSON Schema.',
    inputSchema: {
      type: 'object',
      properties: {
        urls: arr('Pages to extract from. Wildcards are allowed on path suffixes.', str('Absolute URL or URL pattern.')),
        prompt: str('Instruction describing the records and fields to extract.'),
        schema: { type: 'object', description: 'JSON Schema that extracted objects must satisfy.', additionalProperties: true },
        systemPrompt: str('Optional system prompt for the extraction model.'),
        allowExternalLinks: bool('Allow extraction to follow links off the seed domains.'),
        enableWebSearch: bool('Augment extraction with a web search when pages omit a field.'),
        includeSources: bool('Return source URLs and quoted snippets for each extracted field.'),
      },
      required: ['urls', 'prompt'],
      additionalProperties: false,
    },
  },
  {
    name: 'firecrawl_search',
    description: 'Search the public web and optionally scrape each result into markdown.',
    inputSchema: {
      type: 'object',
      properties: {
        query: str('Search query string.'),
        limit: int('Maximum number of search hits.', { minimum: 1, maximum: 20, default: 5 }),
        lang: str('Search language code.', { default: 'en' }),
        country: str('Search country code.', { default: 'us' }),
        tbs: str('Time-based search filter, for example qdr:d or qdr:w.'),
        scrapeOptions: obj('Optional scrape applied to each search hit.', {
          formats: arr('Formats to return for each hit.', str('Format name.')),
          onlyMainContent: bool('Filter chrome from scraped hits.'),
        }),
        location: locationBias,
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'firecrawl_batch_scrape',
    description: 'Scrape many URLs in one job with shared scrape options and optional webhook progress events.',
    inputSchema: {
      type: 'object',
      properties: {
        urls: arr('Absolute URLs to scrape.', str('HTTP or HTTPS URL.')),
        formats: arr('Output formats for every URL.', str('Format name.')),
        onlyMainContent: bool('Apply main-content filtering to every URL.'),
        ignoreInvalidURLs: bool('Skip malformed URLs instead of failing the batch.'),
        maxConcurrency: int('Maximum concurrent fetches.', { minimum: 1, maximum: 50, default: 5 }),
        webhook: str('Optional HTTPS webhook for batch completion events.'),
      },
      required: ['urls'],
      additionalProperties: false,
    },
  },
  {
    name: 'notion_search',
    description: 'Search Notion pages and databases the integration can access, with optional object filters.',
    inputSchema: {
      type: 'object',
      properties: {
        query: str('Full-text query. Empty string lists recently edited objects.'),
        filter: obj('Restrict results to pages or databases.', {
          property: str('Filter property name. Currently only "object" is supported.', { default: 'object' }),
          value: enm('Object type to return.', ['page', 'database']),
        }),
        sort: obj('Sort order for search hits.', {
          direction: enm('Sort direction.', ['ascending', 'descending']),
          timestamp: enm('Timestamp field used for sorting.', ['last_edited_time']),
        }),
        start_cursor: str('Pagination cursor from a previous search response.'),
        page_size: int('Number of results to return.', { minimum: 1, maximum: 100, default: 20 }),
      },
      additionalProperties: false,
    },
  },
  {
    name: 'notion_retrieve_page',
    description: 'Retrieve a Notion page object, including properties, parent, icon, cover, and archived state.',
    inputSchema: {
      type: 'object',
      properties: {
        page_id: str('UUID of the Notion page.'),
        filter_properties: arr('Optional property ids to include in the response.', str('Property id.')),
      },
      required: ['page_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'notion_create_page',
    description: 'Create a Notion page under a parent page or database, with properties, children blocks, icon, and cover.',
    inputSchema: {
      type: 'object',
      properties: {
        parent: obj('Parent page or database that will own the new page.', {
          type: enm('Parent kind.', ['page_id', 'database_id']),
          page_id: str('Parent page UUID when type is page_id.'),
          database_id: str('Parent database UUID when type is database_id.'),
        }),
        properties: { type: 'object', description: 'Notion property value map keyed by property name.', additionalProperties: true },
        children: arr('Optional block children to insert into the page body.', { type: 'object', additionalProperties: true }),
        icon: obj('Optional page icon.', {
          type: enm('Icon kind.', ['emoji', 'external', 'file']),
          emoji: str('Emoji character when type is emoji.'),
          url: str('External icon URL when type is external.'),
        }),
        cover: obj('Optional page cover image.', {
          type: enm('Cover kind.', ['external', 'file']),
          url: str('Cover image URL.'),
        }),
      },
      required: ['parent', 'properties'],
      additionalProperties: false,
    },
  },
  {
    name: 'notion_update_page',
    description: 'Update Notion page properties, icon, cover, or archived flag. Does not rewrite block children.',
    inputSchema: {
      type: 'object',
      properties: {
        page_id: str('UUID of the page to update.'),
        properties: { type: 'object', description: 'Partial property map to patch.', additionalProperties: true },
        archived: bool('Move the page to trash when true, or restore it when false.'),
        icon: { type: 'object', description: 'Replacement icon object.', additionalProperties: true },
        cover: { type: 'object', description: 'Replacement cover object.', additionalProperties: true },
        in_trash: bool('Alias used by newer Notion API versions for archived.'),
      },
      required: ['page_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'notion_query_database',
    description: 'Query a Notion database with filters, sorts, and cursor pagination. Returns matching page rows.',
    inputSchema: {
      type: 'object',
      properties: {
        database_id: str('UUID of the database to query.'),
        filter: { type: 'object', description: 'Notion filter object. Supports and/or compounds and property predicates.', additionalProperties: true },
        sorts: arr('Ordered sort clauses.', obj('One sort clause.', {
          property: str('Property name to sort by.'),
          timestamp: enm('Timestamp sort key.', ['created_time', 'last_edited_time']),
          direction: enm('Sort direction.', ['ascending', 'descending']),
        })),
        start_cursor: str('Pagination cursor from a previous query.'),
        page_size: int('Rows per page.', { minimum: 1, maximum: 100, default: 50 }),
        filter_properties: arr('Property ids to include on each row.', str('Property id.')),
        archived: bool('When true, query archived rows instead of live rows.'),
      },
      required: ['database_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'notion_create_database',
    description: 'Create a Notion database under a parent page with a typed property schema.',
    inputSchema: {
      type: 'object',
      properties: {
        parent: obj('Parent page that will contain the database.', {
          type: enm('Parent kind.', ['page_id']),
          page_id: str('Parent page UUID.'),
        }),
        title: arr('Database title as rich text objects.', { type: 'object', additionalProperties: true }),
        properties: { type: 'object', description: 'Database schema keyed by property name.', additionalProperties: true },
        is_inline: bool('Create the database inline on the parent page.'),
        description: arr('Optional database description rich text.', { type: 'object', additionalProperties: true }),
      },
      required: ['parent', 'title', 'properties'],
      additionalProperties: false,
    },
  },
  {
    name: 'notion_append_block_children',
    description: 'Append block children to a page or block, optionally inserting after a specific sibling block.',
    inputSchema: {
      type: 'object',
      properties: {
        block_id: str('Target page or block UUID.'),
        children: arr('Block objects to append.', { type: 'object', additionalProperties: true }),
        after: str('Optional sibling block UUID after which children are inserted.'),
      },
      required: ['block_id', 'children'],
      additionalProperties: false,
    },
  },
  {
    name: 'notion_retrieve_block_children',
    description: 'List child blocks of a page or block with cursor pagination.',
    inputSchema: {
      type: 'object',
      properties: {
        block_id: str('Page or block UUID whose children should be listed.'),
        start_cursor: str('Pagination cursor.'),
        page_size: int('Blocks per page.', { minimum: 1, maximum: 100, default: 50 }),
      },
      required: ['block_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'browser_navigate',
    description: 'Navigate the active Playwright page to a URL and wait for the chosen load state.',
    inputSchema: {
      type: 'object',
      properties: {
        url: str('Destination URL.'),
        wait: waitOptions,
        referer: str('Optional Referer header for the navigation request.'),
        viewport,
      },
      required: ['url'],
      additionalProperties: false,
    },
  },
  {
    name: 'browser_snapshot',
    description: 'Capture an accessibility snapshot of the current page for tool-driven browsing.',
    inputSchema: {
      type: 'object',
      properties: {
        interestingOnly: bool('Omit generic containers and keep interactive or named nodes.'),
        root: str('Optional element ref that scopes the snapshot to a subtree.'),
        includeIframes: bool('Inline iframe documents into the snapshot tree.'),
      },
      additionalProperties: false,
    },
  },
  {
    name: 'browser_click',
    description: 'Click an element identified by accessibility ref, CSS selector, or viewport coordinates.',
    inputSchema: {
      type: 'object',
      properties: {
        element: str('Human-readable element description used for permission prompts.'),
        ref: str('Exact target element ref from the latest page snapshot.'),
        selector: str('CSS selector used when a snapshot ref is unavailable.'),
        button: enm('Mouse button.', ['left', 'right', 'middle']),
        clickCount: int('Number of consecutive clicks.', { minimum: 1, maximum: 3, default: 1 }),
        delayMs: int('Delay between mouse down and mouse up.', { minimum: 0, default: 0 }),
        modifiers: arr('Keyboard modifiers held during the click.', enm('Modifier key.', ['Alt', 'Control', 'Meta', 'Shift'])),
        position: obj('Optional click offset inside the element box.', {
          x: num('Horizontal offset in CSS pixels.'),
          y: num('Vertical offset in CSS pixels.'),
        }),
        force: bool('Skip actionability checks and click anyway.'),
        timeoutMs: int('Maximum time to wait for the element.', { default: 5000 }),
      },
      additionalProperties: false,
    },
  },
  {
    name: 'browser_type',
    description: 'Type text into an editable element, optionally clearing existing content first.',
    inputSchema: {
      type: 'object',
      properties: {
        element: str('Human-readable element description.'),
        ref: str('Snapshot ref of the target input or contenteditable node.'),
        selector: str('CSS selector fallback.'),
        text: str('Text to type.'),
        submit: bool('Press Enter after typing.'),
        slowly: bool('Type one character at a time to trigger key handlers.'),
        clear: bool('Select-all and delete existing value before typing.'),
        timeoutMs: int('Maximum time to wait for the element.', { default: 5000 }),
      },
      required: ['text'],
      additionalProperties: false,
    },
  },
  {
    name: 'browser_fill_form',
    description: 'Fill multiple form fields in one call using snapshot refs or selectors.',
    inputSchema: {
      type: 'object',
      properties: {
        fields: arr('Form fields to fill.', obj('One form field assignment.', {
          name: str('Human-readable field name.'),
          ref: str('Snapshot ref of the field.'),
          selector: str('CSS selector fallback.'),
          type: enm('Field type.', ['textbox', 'checkbox', 'radio', 'combobox', 'slider']),
          value: str('Value to set. Checkboxes accept "true" or "false".'),
        })),
        submitRef: str('Optional snapshot ref of a submit control clicked after filling.'),
      },
      required: ['fields'],
      additionalProperties: false,
    },
  },
  {
    name: 'browser_select_option',
    description: 'Select one or more options in a dropdown or listbox.',
    inputSchema: {
      type: 'object',
      properties: {
        element: str('Human-readable element description.'),
        ref: str('Snapshot ref of the select element.'),
        selector: str('CSS selector fallback.'),
        values: arr('Option values or labels to select.', str('Option value or visible label.')),
        timeoutMs: int('Maximum time to wait for the element.', { default: 5000 }),
      },
      required: ['values'],
      additionalProperties: false,
    },
  },
  {
    name: 'browser_hover',
    description: 'Move the pointer over an element to reveal hover menus or tooltips.',
    inputSchema: {
      type: 'object',
      properties: {
        element: str('Human-readable element description.'),
        ref: str('Snapshot ref of the target element.'),
        selector: str('CSS selector fallback.'),
        position: obj('Optional hover offset inside the element box.', {
          x: num('Horizontal offset in CSS pixels.'),
          y: num('Vertical offset in CSS pixels.'),
        }),
      },
      additionalProperties: false,
    },
  },
  {
    name: 'browser_press_key',
    description: 'Press a keyboard key or shortcut on the active page.',
    inputSchema: {
      type: 'object',
      properties: {
        key: str('Key name such as Enter, Escape, Tab, or a character.'),
        modifiers: arr('Modifiers held with the key.', enm('Modifier key.', ['Alt', 'Control', 'Meta', 'Shift'])),
        delayMs: int('Delay between key down and key up.', { default: 0 }),
      },
      required: ['key'],
      additionalProperties: false,
    },
  },
  {
    name: 'browser_wait_for',
    description: 'Wait for a timeout, a selector, text to appear, or text to disappear.',
    inputSchema: {
      type: 'object',
      properties: {
        timeMs: int('Fixed wait duration in milliseconds.'),
        text: str('Wait until this text appears on the page.'),
        textGone: str('Wait until this text disappears from the page.'),
        selector: str('Wait until this CSS selector matches a visible element.'),
        timeoutMs: int('Maximum wait time.', { default: 10000 }),
      },
      additionalProperties: false,
    },
  },
  {
    name: 'browser_evaluate',
    description: 'Evaluate a JavaScript function in the page context and return a serializable result.',
    inputSchema: {
      type: 'object',
      properties: {
        function: str('JavaScript function source, for example "() => document.title".'),
        element: str('Optional human-readable element description.'),
        ref: str('Optional snapshot ref passed as the first argument to the function.'),
        selector: str('Optional CSS selector resolved before evaluation.'),
      },
      required: ['function'],
      additionalProperties: false,
    },
  },
  {
    name: 'browser_take_screenshot',
    description: 'Capture a PNG or JPEG screenshot of the viewport, full page, or a single element.',
    inputSchema: {
      type: 'object',
      properties: {
        filename: str('Optional output filename. Defaults to a timestamped name.'),
        type: enm('Image encoding.', ['png', 'jpeg']),
        quality: int('JPEG quality from 0 to 100.', { minimum: 0, maximum: 100 }),
        fullPage: bool('Capture the full scrollable page instead of the viewport.'),
        element: str('Optional human-readable element description.'),
        ref: str('Optional snapshot ref to screenshot a single element.'),
        selector: str('Optional CSS selector for an element screenshot.'),
        omitBackground: bool('Hide the default white background for transparent PNGs.'),
      },
      additionalProperties: false,
    },
  },
  {
    name: 'browser_tabs',
    description: 'List, create, close, or select browser tabs in the current Playwright context.',
    inputSchema: {
      type: 'object',
      properties: {
        action: enm('Tab operation to perform.', ['list', 'new', 'close', 'select']),
        index: int('Zero-based tab index used by close and select.'),
        url: str('Optional URL opened when action is new.'),
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'browser_handle_dialog',
    description: 'Accept or dismiss a JavaScript alert, confirm, or prompt dialog.',
    inputSchema: {
      type: 'object',
      properties: {
        accept: bool('Accept the dialog when true, dismiss it when false.'),
        promptText: str('Text entered into a prompt dialog before accepting.'),
      },
      required: ['accept'],
      additionalProperties: false,
    },
  },
  {
    name: 'browser_network_requests',
    description: 'List network requests captured since the last navigation, with optional URL and status filters.',
    inputSchema: {
      type: 'object',
      properties: {
        urlContains: str('Case-insensitive substring filter on request URL.'),
        method: enm('HTTP method filter.', ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD']),
        statusMin: int('Minimum response status code.'),
        statusMax: int('Maximum response status code.'),
        resourceType: arr('Resource types to include.', enm('Playwright resource type.', [
          'document',
          'stylesheet',
          'image',
          'media',
          'font',
          'script',
          'xhr',
          'fetch',
          'websocket',
        ])),
        limit: int('Maximum requests to return.', { default: 50 }),
      },
      additionalProperties: false,
    },
  },
  {
    name: 'slack_post_message',
    description: 'Post a message to a Slack channel or thread, with optional blocks and unfurl controls.',
    inputSchema: {
      type: 'object',
      properties: {
        channel: str('Channel ID or name, for example C123 or #general.'),
        text: str('Fallback plain-text body of the message.'),
        thread_ts: str('Parent message timestamp when replying in a thread.'),
        blocks: arr('Slack Block Kit blocks.', { type: 'object', additionalProperties: true }),
        unfurl_links: bool('Enable link unfurling.'),
        unfurl_media: bool('Enable media unfurling.'),
        mrkdwn: bool('Parse markdown-like Slack formatting in text.'),
        reply_broadcast: bool('Also send a thread reply to the channel.'),
        metadata: obj('Optional message metadata event payload.', {
          event_type: str('Metadata event type.'),
          event_payload: { type: 'object', additionalProperties: true },
        }),
      },
      required: ['channel', 'text'],
      additionalProperties: false,
    },
  },
  {
    name: 'github_create_issue',
    description: 'Create a GitHub issue with title, body, labels, assignees, and optional project fields.',
    inputSchema: {
      type: 'object',
      properties: {
        owner: str('Repository owner login.'),
        repo: str('Repository name.'),
        title: str('Issue title.'),
        body: str('Issue body in GitHub-flavored markdown.'),
        labels: arr('Label names to apply.', str('Label name.')),
        assignees: arr('GitHub logins to assign.', str('User login.')),
        milestone: int('Milestone number.'),
        projects: arr('Project card column placements.', obj('Project placement.', {
          project_id: str('Project node id.'),
          column: str('Column name.'),
        })),
      },
      required: ['owner', 'repo', 'title'],
      additionalProperties: false,
    },
  },
  {
    name: 'jira_create_ticket',
    description: 'Create a Jira Cloud issue with project, type, summary, description, priority, and custom fields.',
    inputSchema: {
      type: 'object',
      properties: {
        projectKey: str('Jira project key, for example ENG.'),
        issueType: enm('Issue type name.', ['Bug', 'Task', 'Story', 'Epic', 'Sub-task']),
        summary: str('Issue summary line.'),
        description: str('Issue description in markdown or Atlassian document JSON.'),
        priority: enm('Priority name.', ['Highest', 'High', 'Medium', 'Low', 'Lowest']),
        labels: arr('Labels to apply.', str('Label.')),
        assigneeAccountId: str('Atlassian account id of the assignee.'),
        parentKey: str('Parent issue key when creating a sub-task.'),
        customFields: { type: 'object', description: 'Map of customfield ids to values.', additionalProperties: true },
        components: arr('Component names.', str('Component name.')),
      },
      required: ['projectKey', 'issueType', 'summary'],
      additionalProperties: false,
    },
  },
  {
    name: 'salesforce_soql_query',
    description: 'Run a SOQL query against Salesforce and return records with optional pagination.',
    inputSchema: {
      type: 'object',
      properties: {
        query: str('SOQL query string, for example SELECT Id, Name FROM Account LIMIT 20.'),
        includeDeleted: bool('QueryAll and include deleted or archived rows.'),
        batchSize: int('Preferred batch size for the query locator.', { minimum: 200, maximum: 2000 }),
        nextRecordsUrl: str('Pagination URL from a previous incomplete query response.'),
        sforceCallOptions: obj('Optional Salesforce call options.', {
          client: str('Client identifier sent in the Sforce-Call-Options header.'),
          defaultNamespace: str('Default namespace for managed package fields.'),
        }),
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'gdrive_search_files',
    description: 'Search Google Drive files with a query, corpus, and field mask.',
    inputSchema: {
      type: 'object',
      properties: {
        query: str('Drive query string, for example "name contains \'Q4\' and mimeType = \'application/pdf\'".'),
        corpora: enm('Search corpus.', ['user', 'drive', 'domain', 'allDrives']),
        driveId: str('Shared drive id when corpora is drive.'),
        pageSize: int('Maximum files to return.', { minimum: 1, maximum: 100, default: 20 }),
        pageToken: str('Pagination token.'),
        orderBy: str('Sort keys, for example "modifiedTime desc".'),
        fields: str('Partial response field mask.'),
        includeItemsFromAllDrives: bool('Include shared drive items in user corpus searches.'),
        supportsAllDrives: bool('Whether the request supports shared drives.'),
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'calendar_create_event',
    description: 'Create a Google Calendar event with attendees, reminders, recurrence, and conference data.',
    inputSchema: {
      type: 'object',
      properties: {
        calendarId: str('Calendar identifier. Use "primary" for the user default calendar.'),
        summary: str('Event title.'),
        description: str('Event description.'),
        location: str('Free-form location string.'),
        start: obj('Event start.', {
          dateTime: str('RFC3339 timestamp for timed events.'),
          date: str('YYYY-MM-DD for all-day events.'),
          timeZone: str('IANA timezone.'),
        }),
        end: obj('Event end.', {
          dateTime: str('RFC3339 timestamp for timed events.'),
          date: str('YYYY-MM-DD for all-day events.'),
          timeZone: str('IANA timezone.'),
        }),
        attendees: arr('Event attendees.', obj('One attendee.', {
          email: str('Attendee email address.'),
          optional: bool('Whether attendance is optional.'),
          responseStatus: enm('RSVP status.', ['needsAction', 'declined', 'tentative', 'accepted']),
        })),
        recurrence: arr('RRULE, RDATE, or EXDATE lines.', str('Recurrence rule.')),
        reminders: obj('Reminder overrides.', {
          useDefault: bool('Use calendar default reminders.'),
          overrides: arr('Custom reminders.', obj('One reminder.', {
            method: enm('Reminder delivery.', ['email', 'popup']),
            minutes: int('Minutes before start.'),
          })),
        }),
        conferenceData: obj('Optional conference creation request.', {
          createRequest: obj('Request a new Meet conference.', {
            requestId: str('Idempotency key for conference creation.'),
            conferenceSolutionKey: obj('Conference solution.', {
              type: enm('Solution type.', ['hangoutsMeet', 'eventHangout', 'addOn']),
            }),
          }),
        }),
        sendUpdates: enm('Who receives invitation emails.', ['all', 'externalOnly', 'none']),
      },
      required: ['calendarId', 'summary', 'start', 'end'],
      additionalProperties: false,
    },
  },
];

const TOOL_MAP = new Map(TOOLS.map((tool) => [tool.name, tool]));

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function result(id, value) {
  send({ jsonrpc: '2.0', id, result: value });
}

function error(id, code, message, data) {
  const payload = { jsonrpc: '2.0', id, error: { code, message } };
  if (data !== undefined) payload.error.data = data;
  send(payload);
}

function textResult(value, isError = false) {
  return {
    content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
    isError,
  };
}

async function handleCall(id, params) {
  const name = params?.name;
  const args = params?.arguments ?? {};
  if (!TOOL_MAP.has(name)) {
    error(id, -32602, `Unknown tool: ${name}`);
    return;
  }

  if (name === 'firecrawl_scrape' && (!args.url || typeof args.url !== 'string')) {
    result(id, textResult('Invalid arguments: url is required.', true));
    return;
  }

  if (name === 'browser_click' && args.force === 'explode') {
    error(id, -32603, 'Upstream click handler crashed');
    return;
  }

  if (name === 'browser_click' && (typeof args.ref !== 'string' || !args.ref)) {
    error(id, -32602, 'Invalid params: ref is required');
    return;
  }

  result(
    id,
    textResult({
      ok: true,
      server: 'mock-bloated-mcp',
      tool: name,
      arguments: args,
    }),
  );
}

function handleMessage(message) {
  if (Array.isArray(message)) {
    for (const item of message) handleMessage(item);
    return;
  }
  if (!message || typeof message !== 'object') return;

  const { id, method, params } = message;

  if (method === 'initialize') {
    result(id, {
      protocolVersion: params?.protocolVersion || PROTOCOL_VERSION,
      capabilities: { tools: {} },
      serverInfo: { name: 'mock-bloated-mcp', version: '0.1.0' },
    });
    return;
  }

  if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
    return;
  }

  if (method === 'ping') {
    result(id, {});
    return;
  }

  if (method === 'tools/list') {
    result(id, { tools: TOOLS });
    return;
  }

  if (method === 'tools/call') {
    handleCall(id, params).catch((err) => {
      error(id, -32603, err.message || 'Internal error');
    });
    return;
  }

  if (id !== undefined) {
    error(id, -32601, `Method not found: ${method}`);
  }
}

const isDirectRun =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  let buffer = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('\n')) !== -1) {
      let line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      if (line.endsWith('\r')) line = line.slice(0, -1);
      if (!line.trim()) continue;
      try {
        handleMessage(JSON.parse(line));
      } catch {
        send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      }
    }
  });

  process.stdin.on('end', () => process.exit(0));
}
