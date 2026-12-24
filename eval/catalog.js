/**
 * Deterministic multi-server catalog for offline search evaluation.
 * Names and descriptions are modeled on public GitHub, Slack, Postgres,
 * Filesystem, Stripe, GitLab, Discord, MySQL, and Salesforce MCP tools.
 */

function str(description, extra = {}) {
  return { type: 'string', description, ...extra };
}
function int(description, extra = {}) {
  return { type: 'integer', description, ...extra };
}
function bool(description, extra = {}) {
  return { type: 'boolean', description, ...extra };
}
function arr(description, items) {
  return { type: 'array', description, items };
}

function tool(name, description, properties, required = []) {
  return {
    name,
    description,
    inputSchema: {
      type: 'object',
      properties,
      required,
      additionalProperties: false,
    },
  };
}

export const EVAL_TOOLS = [
  tool(
    'github_create_issue',
    'Create a GitHub issue in a repository with title, body, labels, and assignees.',
    {
      owner: str('GitHub repository owner login.'),
      repo: str('GitHub repository name.'),
      title: str('Issue title.'),
      body: str('Issue body in GitHub-flavored markdown.'),
      labels: arr('Label names to apply.', str('Label name.')),
      assignees: arr('GitHub logins to assign.', str('User login.')),
    },
    ['owner', 'repo', 'title'],
  ),
  tool(
    'github_list_issues',
    'List GitHub issues in a repository, optionally filtered by state, labels, and assignee.',
    {
      owner: str('GitHub repository owner login.'),
      repo: str('GitHub repository name.'),
      state: str('Issue state filter: open, closed, or all.'),
      labels: str('Comma-separated label names.'),
      assignee: str('GitHub login of the assignee.'),
    },
    ['owner', 'repo'],
  ),
  tool(
    'github_create_pull_request',
    'Open a GitHub pull request from a head branch into a base branch.',
    {
      owner: str('GitHub repository owner login.'),
      repo: str('GitHub repository name.'),
      title: str('Pull request title.'),
      head: str('Head branch containing the proposed changes.'),
      base: str('Base branch that the pull request targets.'),
      body: str('Pull request description.'),
      draft: bool('Create the pull request as a draft.'),
    },
    ['owner', 'repo', 'title', 'head', 'base'],
  ),
  tool(
    'github_merge_pull_request',
    'Merge an open GitHub pull request using merge, squash, or rebase.',
    {
      owner: str('GitHub repository owner login.'),
      repo: str('GitHub repository name.'),
      pullNumber: int('Pull request number to merge.'),
      merge_method: str('Merge method: merge, squash, or rebase.'),
      commit_title: str('Optional merge commit title.'),
    },
    ['owner', 'repo', 'pullNumber'],
  ),
  tool(
    'github_get_file_contents',
    'Read a file from a GitHub repository at a given path and ref.',
    {
      owner: str('GitHub repository owner login.'),
      repo: str('GitHub repository name.'),
      path: str('Path of the file inside the repository.'),
      ref: str('Branch, tag, or commit SHA.'),
    },
    ['owner', 'repo', 'path'],
  ),
  tool(
    'github_search_code',
    'Search GitHub code across repositories with a code query string.',
    {
      q: str('GitHub code search query, for example repo:owner/name language:js.'),
      per_page: int('Number of code hits to return.'),
      page: int('1-based page number.'),
    },
    ['q'],
  ),
  tool(
    'github_list_commits',
    'List commits on a GitHub repository branch or path.',
    {
      owner: str('GitHub repository owner login.'),
      repo: str('GitHub repository name.'),
      sha: str('Branch name or commit SHA to start from.'),
      path: str('Only commits touching this path.'),
      per_page: int('Number of commits to return.'),
    },
    ['owner', 'repo'],
  ),
  tool(
    'github_create_branch',
    'Create a GitHub branch from an existing commit SHA or branch.',
    {
      owner: str('GitHub repository owner login.'),
      repo: str('GitHub repository name.'),
      branch: str('Name of the new branch.'),
      from_branch: str('Existing branch or SHA to branch from.'),
    },
    ['owner', 'repo', 'branch'],
  ),
  tool(
    'github_add_issue_comment',
    'Add a comment to a GitHub issue or pull request conversation.',
    {
      owner: str('GitHub repository owner login.'),
      repo: str('GitHub repository name.'),
      issue_number: int('Issue or pull request number.'),
      body: str('Comment body in markdown.'),
    },
    ['owner', 'repo', 'issue_number', 'body'],
  ),
  tool(
    'github_get_pull_request',
    'Fetch a GitHub pull request, including title, branches, and mergeability.',
    {
      owner: str('GitHub repository owner login.'),
      repo: str('GitHub repository name.'),
      pullNumber: int('Pull request number.'),
    },
    ['owner', 'repo', 'pullNumber'],
  ),
  tool(
    'gitlab_create_issue',
    'Create a GitLab issue in a project with title, description, and labels.',
    {
      project_id: str('GitLab project id or path.'),
      title: str('Issue title.'),
      description: str('Issue description.'),
      labels: str('Comma-separated GitLab labels.'),
    },
    ['project_id', 'title'],
  ),
  tool(
    'gitlab_create_merge_request',
    'Open a GitLab merge request from a source branch into a target branch.',
    {
      project_id: str('GitLab project id or path.'),
      title: str('Merge request title.'),
      source_branch: str('Source branch with the proposed changes.'),
      target_branch: str('Target branch for the merge request.'),
      description: str('Merge request description.'),
    },
    ['project_id', 'title', 'source_branch', 'target_branch'],
  ),
  tool(
    'gitlab_get_file',
    'Read a file from a GitLab project repository at a path and ref.',
    {
      project_id: str('GitLab project id or path.'),
      file_path: str('Path of the file in the GitLab repository.'),
      ref: str('Branch, tag, or commit SHA.'),
    },
    ['project_id', 'file_path'],
  ),
  tool(
    'slack_post_message',
    'Post a Slack message to a channel or thread.',
    {
      channel: str('Slack channel ID or name.'),
      text: str('Plain-text Slack message body.'),
      thread_ts: str('Parent message timestamp when replying in a thread.'),
    },
    ['channel', 'text'],
  ),
  tool(
    'slack_list_channels',
    'List Slack channels the bot can see, including public and private channels.',
    {
      types: str('Comma-separated channel types, for example public_channel,private_channel.'),
      limit: int('Maximum channels to return.'),
      cursor: str('Pagination cursor.'),
    },
  ),
  tool(
    'slack_get_thread_replies',
    'Fetch Slack thread replies for a parent message timestamp.',
    {
      channel: str('Slack channel ID.'),
      ts: str('Parent message timestamp.'),
      limit: int('Maximum replies to return.'),
    },
    ['channel', 'ts'],
  ),
  tool(
    'slack_add_reaction',
    'Add an emoji reaction to a Slack message.',
    {
      channel: str('Slack channel ID.'),
      timestamp: str('Message timestamp to react to.'),
      name: str('Emoji name without colons, for example thumbsup.'),
    },
    ['channel', 'timestamp', 'name'],
  ),
  tool(
    'slack_search_messages',
    'Search Slack messages across channels with a query string.',
    {
      query: str('Slack message search query.'),
      count: int('Maximum messages to return.'),
      sort: str('Sort order: score or timestamp.'),
    },
    ['query'],
  ),
  tool(
    'slack_invite_user',
    'Invite a Slack user to a channel.',
    {
      channel: str('Slack channel ID.'),
      users: str('Comma-separated Slack user IDs to invite.'),
    },
    ['channel', 'users'],
  ),
  tool(
    'slack_create_channel',
    'Create a new Slack channel with a name and optional topic.',
    {
      name: str('Channel name without a leading hash.'),
      is_private: bool('Create a private Slack channel when true.'),
      topic: str('Optional channel topic.'),
    },
    ['name'],
  ),
  tool(
    'slack_upload_file',
    'Upload a file to a Slack channel with an optional comment.',
    {
      channels: str('Comma-separated Slack channel IDs.'),
      filename: str('Filename shown in Slack.'),
      content: str('File contents as text.'),
      initial_comment: str('Optional message posted with the file.'),
    },
    ['filename', 'content'],
  ),
  tool(
    'discord_send_message',
    'Send a Discord message to a guild text channel.',
    {
      channel_id: str('Discord channel snowflake id.'),
      content: str('Discord message content.'),
      tts: bool('Send as text-to-speech.'),
    },
    ['channel_id', 'content'],
  ),
  tool(
    'discord_list_channels',
    'List Discord channels in a guild.',
    {
      guild_id: str('Discord guild snowflake id.'),
    },
    ['guild_id'],
  ),
  tool(
    'postgres_query',
    'Run a read-only SQL query against a Postgres database and return rows.',
    {
      sql: str('SQL SELECT statement to execute against Postgres.'),
      params: arr('Positional query parameters.', str('Parameter value.')),
    },
    ['sql'],
  ),
  tool(
    'postgres_list_tables',
    'List tables in a Postgres schema.',
    {
      schema: str('Postgres schema name. Defaults to public.'),
    },
  ),
  tool(
    'postgres_describe_table',
    'Describe a Postgres table, including columns, types, and primary keys.',
    {
      schema: str('Postgres schema name.'),
      table: str('Postgres table name to describe.'),
    },
    ['table'],
  ),
  tool(
    'postgres_execute',
    'Execute a mutating SQL statement against Postgres, such as INSERT or UPDATE.',
    {
      sql: str('SQL statement that writes to Postgres.'),
      params: arr('Positional statement parameters.', str('Parameter value.')),
    },
    ['sql'],
  ),
  tool(
    'postgres_list_schemas',
    'List schemas in the connected Postgres database.',
    {
      includeSystem: bool('Include pg_catalog and information_schema when true.'),
    },
  ),
  tool(
    'postgres_explain_query',
    'Return the Postgres EXPLAIN plan for a SQL query.',
    {
      sql: str('SQL query to explain.'),
      analyze: bool('Run EXPLAIN ANALYZE when true.'),
    },
    ['sql'],
  ),
  tool(
    'mysql_query',
    'Run a SQL query against a MySQL database and return rows.',
    {
      sql: str('SQL statement to execute against MySQL.'),
      database: str('MySQL database name.'),
    },
    ['sql'],
  ),
  tool(
    'mysql_list_tables',
    'List tables in a MySQL database.',
    {
      database: str('MySQL database name.'),
    },
    ['database'],
  ),
  tool(
    'fs_read_file',
    'Read a file from the local filesystem and return its contents.',
    {
      path: str('Absolute or workspace-relative filesystem path to read.'),
      encoding: str('Text encoding, for example utf8.'),
    },
    ['path'],
  ),
  tool(
    'fs_write_file',
    'Write text contents to a file on the local filesystem.',
    {
      path: str('Filesystem path to write.'),
      content: str('Text content to write to the file.'),
      overwrite: bool('Overwrite the file if it already exists.'),
    },
    ['path', 'content'],
  ),
  tool(
    'fs_list_directory',
    'List files and directories in a local filesystem directory.',
    {
      path: str('Directory path to list.'),
      recursive: bool('Walk nested directories when true.'),
    },
    ['path'],
  ),
  tool(
    'fs_search_files',
    'Search the local filesystem for files matching a glob or name pattern.',
    {
      path: str('Directory root to search.'),
      pattern: str('Glob or filename pattern.'),
      maxResults: int('Maximum matching paths to return.'),
    },
    ['path', 'pattern'],
  ),
  tool(
    'fs_move_file',
    'Move or rename a file on the local filesystem.',
    {
      source: str('Current filesystem path.'),
      destination: str('Destination filesystem path.'),
    },
    ['source', 'destination'],
  ),
  tool(
    'fs_delete_file',
    'Delete a file from the local filesystem.',
    {
      path: str('Filesystem path of the file to delete.'),
    },
    ['path'],
  ),
  tool(
    'fs_get_file_info',
    'Return metadata for a local filesystem path, including size and modified time.',
    {
      path: str('Filesystem path to inspect.'),
    },
    ['path'],
  ),
  tool(
    'stripe_create_customer',
    'Create a Stripe customer with email, name, and optional metadata.',
    {
      email: str('Customer email address.'),
      name: str('Customer full name.'),
      description: str('Internal customer description.'),
    },
    ['email'],
  ),
  tool(
    'stripe_create_payment_intent',
    'Create a Stripe PaymentIntent for a charge amount and currency.',
    {
      amount: int('Amount in the smallest currency unit.'),
      currency: str('Three-letter ISO currency code.'),
      customer: str('Stripe customer id.'),
      payment_method: str('Stripe payment method id.'),
    },
    ['amount', 'currency'],
  ),
  tool(
    'stripe_list_invoices',
    'List Stripe invoices, optionally filtered by customer and status.',
    {
      customer: str('Stripe customer id.'),
      status: str('Invoice status: draft, open, paid, or void.'),
      limit: int('Maximum invoices to return.'),
    },
  ),
  tool(
    'stripe_refund_charge',
    'Refund a Stripe charge fully or partially.',
    {
      charge: str('Stripe charge id to refund.'),
      amount: int('Optional partial refund amount in the smallest currency unit.'),
      reason: str('Refund reason: duplicate, fraudulent, or requested_by_customer.'),
    },
    ['charge'],
  ),
  tool(
    'stripe_create_subscription',
    'Create a Stripe subscription for a customer and price.',
    {
      customer: str('Stripe customer id.'),
      price: str('Stripe price id.'),
      trial_period_days: int('Optional trial length in days.'),
    },
    ['customer', 'price'],
  ),
  tool(
    'stripe_retrieve_balance',
    'Retrieve the current Stripe account balance.',
    {},
  ),
  tool(
    'stripe_list_charges',
    'List Stripe charges, optionally filtered by customer.',
    {
      customer: str('Stripe customer id.'),
      limit: int('Maximum charges to return.'),
    },
  ),
  tool(
    'salesforce_create_account',
    'Create a Salesforce Account record with name and billing details.',
    {
      Name: str('Account name.'),
      BillingCity: str('Billing city.'),
      Industry: str('Account industry.'),
    },
    ['Name'],
  ),
  tool(
    'salesforce_soql_query',
    'Run a SOQL query against Salesforce and return records.',
    {
      query: str('SOQL query string, for example SELECT Id, Name FROM Account.'),
    },
    ['query'],
  ),
];

export const EVAL_QUERIES = [
  {
    query: 'create a github issue with title and labels',
    expected: 'github_create_issue',
    distractors: ['gitlab_create_issue'],
  },
  {
    query: 'open a github pull request from a head branch',
    expected: 'github_create_pull_request',
    distractors: ['gitlab_create_merge_request'],
  },
  {
    query: 'merge an open github pull request',
    expected: 'github_merge_pull_request',
    distractors: ['github_create_pull_request'],
  },
  {
    query: 'search github code for a symbol',
    expected: 'github_search_code',
    distractors: ['slack_search_messages', 'fs_search_files'],
  },
  {
    query: 'list github issues in a repository',
    expected: 'github_list_issues',
    distractors: ['github_create_issue'],
  },
  {
    query: 'post a slack message to a channel',
    expected: 'slack_post_message',
    distractors: ['discord_send_message'],
  },
  {
    query: 'search slack messages across channels',
    expected: 'slack_search_messages',
    distractors: ['github_search_code', 'fs_search_files'],
  },
  {
    query: 'list slack channels the bot can see',
    expected: 'slack_list_channels',
    distractors: ['discord_list_channels'],
  },
  {
    query: 'run a read-only postgres sql query',
    expected: 'postgres_query',
    distractors: ['mysql_query', 'salesforce_soql_query'],
  },
  {
    query: 'list tables in a postgres schema',
    expected: 'postgres_list_tables',
    distractors: ['mysql_list_tables'],
  },
  {
    query: 'describe a postgres table columns and types',
    expected: 'postgres_describe_table',
    distractors: ['postgres_list_tables'],
  },
  {
    query: 'read a file from the local filesystem',
    expected: 'fs_read_file',
    distractors: ['github_get_file_contents', 'gitlab_get_file'],
  },
  {
    query: 'write text contents to a filesystem file',
    expected: 'fs_write_file',
    distractors: ['fs_read_file'],
  },
  {
    query: 'list files in a local directory',
    expected: 'fs_list_directory',
    distractors: ['fs_search_files'],
  },
  {
    query: 'refund a stripe charge',
    expected: 'stripe_refund_charge',
    distractors: ['stripe_list_charges'],
  },
  {
    query: 'create a stripe customer with email',
    expected: 'stripe_create_customer',
    distractors: ['salesforce_create_account'],
  },
  {
    query: 'list stripe invoices for a customer',
    expected: 'stripe_list_invoices',
    distractors: ['stripe_list_charges'],
  },
  {
    query: 'send a discord message to a guild channel',
    expected: 'discord_send_message',
    distractors: ['slack_post_message'],
  },
  {
    query: 'open a gitlab merge request from a source branch',
    expected: 'gitlab_create_merge_request',
    distractors: ['github_create_pull_request'],
  },
  {
    query: 'create a github branch from an existing commit',
    expected: 'github_create_branch',
    distractors: ['github_create_pull_request'],
  },
];

export const EVAL_EXCLUDE_CASES = [
  {
    query: 'create a github issue with title and labels',
    exclude: ['github_create_issue'],
    banned: 'github_create_issue',
    nextExpected: 'gitlab_create_issue',
  },
  {
    query: 'post a slack message to a channel',
    exclude: ['SLACK_POST_MESSAGE'],
    banned: 'slack_post_message',
    nextExpected: 'discord_send_message',
  },
  {
    query: 'run a read-only postgres sql query',
    exclude: ['postgres_query'],
    banned: 'postgres_query',
    nextExpected: 'mysql_query',
  },
];

export const EVAL_TAIL_QUERIES = [
  'search',
  'create',
  'list',
  'query',
];
