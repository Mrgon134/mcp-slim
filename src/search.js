const K1 = 1.2;
const B = 0.75;

export function tokenize(text) {
  if (text == null) return [];
  const normalized = String(text)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([A-Za-z])([0-9])/g, '$1 $2')
    .replace(/([0-9])([A-Za-z])/g, '$1 $2')
    .replace(/[_\-./:\\]+/g, ' ')
    .toLowerCase();
  return normalized.split(/[^a-z0-9]+/).filter((token) => token.length > 0);
}

function collectSchemaTerms(schema, out) {
  if (!schema || typeof schema !== 'object') return;
  if (schema.title) out.push(String(schema.title));
  if (schema.description) out.push(String(schema.description));
  if (schema.properties && typeof schema.properties === 'object') {
    for (const [name, value] of Object.entries(schema.properties)) {
      out.push(name);
      collectSchemaTerms(value, out);
    }
  }
  if (schema.items) collectSchemaTerms(schema.items, out);
  if (Array.isArray(schema.anyOf)) schema.anyOf.forEach((item) => collectSchemaTerms(item, out));
  if (Array.isArray(schema.oneOf)) schema.oneOf.forEach((item) => collectSchemaTerms(item, out));
  if (Array.isArray(schema.allOf)) schema.allOf.forEach((item) => collectSchemaTerms(item, out));
  if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
    collectSchemaTerms(schema.additionalProperties, out);
  }
}

export function toolDocumentText(tool) {
  const parts = [];
  if (tool?.name) {
    parts.push(tool.name);
    parts.push(tool.name);
    parts.push(tool.name);
  }
  if (tool?.title) parts.push(tool.title);
  if (tool?.description) parts.push(tool.description);
  collectSchemaTerms(tool?.inputSchema, parts);
  return parts.join(' ');
}

function termFreq(tokens) {
  const tf = new Map();
  for (const token of tokens) tf.set(token, (tf.get(token) || 0) + 1);
  return tf;
}

export class Bm25Index {
  constructor(tools) {
    this.tools = Array.isArray(tools) ? tools : [];
    this.docs = this.tools.map((tool) => {
      const tokens = tokenize(toolDocumentText(tool));
      return {
        tool,
        tokens,
        tf: termFreq(tokens),
        length: tokens.length || 1,
        nameTokens: new Set(tokenize(tool.name || '')),
        nameLower: String(tool.name || '').toLowerCase(),
      };
    });
    this.avgdl =
      this.docs.reduce((sum, doc) => sum + doc.length, 0) / (this.docs.length || 1);
    this.df = new Map();
    for (const doc of this.docs) {
      for (const term of doc.tf.keys()) {
        this.df.set(term, (this.df.get(term) || 0) + 1);
      }
    }
    this.N = this.docs.length;
  }

  idf(term) {
    const df = this.df.get(term) || 0;
    return Math.log(1 + (this.N - df + 0.5) / (df + 0.5));
  }

  scoreDoc(doc, queryTokens) {
    let score = 0;
    for (const term of queryTokens) {
      const tf = doc.tf.get(term) || 0;
      if (!tf) continue;
      const idf = this.idf(term);
      const denom = tf + K1 * (1 - B + B * (doc.length / this.avgdl));
      score += idf * ((tf * (K1 + 1)) / denom);
      if (doc.nameTokens.has(term)) score += idf * 1.5;
    }
    return score;
  }

  rank(query, { exclude } = {}) {
    const queryTokens = tokenize(query);
    if (queryTokens.length === 0) return [];

    const excluded = exclude instanceof Set ? exclude : normalizeExcludeSet(exclude);
    const queryLower = String(query).trim().toLowerCase();
    return this.docs
      .map((doc) => {
        let score = this.scoreDoc(doc, queryTokens);
        if (doc.nameLower === queryLower) score += 100;
        else if (doc.nameLower.includes(queryLower) && queryLower.length >= 3) score += 8;
        return { tool: doc.tool, score, nameLower: doc.nameLower };
      })
      .filter((entry) => entry.score > 0 && !excluded.has(entry.nameLower))
      .sort((a, b) => b.score - a.score || a.tool.name.localeCompare(b.tool.name))
      .map(({ tool, score }) => ({ tool, score }));
  }

  search(query, limit = 5, options = {}) {
    return this.rank(query, options).slice(0, Math.max(1, limit));
  }
}

export function normalizeExcludeSet(exclude) {
  const excluded = new Set();
  if (exclude == null) return excluded;
  if (!Array.isArray(exclude)) {
    throw new Error('exclude must be an array of tool names');
  }
  if (exclude.length > 100) {
    throw new Error('exclude cannot contain more than 100 tool names');
  }
  for (const item of exclude) {
    if (typeof item !== 'string') {
      throw new Error('exclude entries must be strings');
    }
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (trimmed.length > 200) {
      throw new Error('exclude entries must be 200 characters or fewer');
    }
    excluded.add(trimmed.toLowerCase());
  }
  return excluded;
}

export function searchTools(tools, query, limit = 5, options = {}) {
  return new Bm25Index(tools).search(query, limit, options);
}
