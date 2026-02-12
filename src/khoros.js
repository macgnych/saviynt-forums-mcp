import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const API_BASE = 'https://forums.saviynt.com/api/2.0/search';

function getSessionCookie() {
  // Try env var first, then config file
  if (process.env.KHOROS_SESSION_ID) {
    return process.env.KHOROS_SESSION_ID;
  }
  try {
    const configPath = join(__dirname, '..', '.session');
    return readFileSync(configPath, 'utf-8').trim();
  } catch {
    throw new Error('No session cookie found. Set KHOROS_SESSION_ID env var or create .session file.');
  }
}

async function liql(query) {
  const cookie = getSessionCookie();
  const url = `${API_BASE}?q=${encodeURIComponent(query)}`;

  const res = await fetch(url, {
    headers: {
      'Accept': 'application/json',
      'Cookie': `LiSESSIONID=${cookie}`,
    },
  });

  if (!res.ok) {
    throw new Error(`Khoros API returned ${res.status}: ${await res.text()}`);
  }

  const data = await res.json();

  if (data.status === 'error') {
    throw new Error(`LiQL error ${data.data?.code}: ${data.message}`);
  }

  return data.data;
}

export async function searchForums(query, board, limit = 20) {
  let where = `body MATCHES '${query.replace(/'/g, "''")}'`;
  if (board) {
    where += ` AND board.id = '${board.replace(/'/g, "''")}'`;
  }

  const liqlQuery = `SELECT id,subject,teaser,post_time,view_href,board.id,board.title,depth,is_solution FROM messages WHERE ${where} ORDER BY post_time DESC LIMIT ${limit}`;

  const data = await liql(liqlQuery);
  return {
    query,
    board: board || null,
    count: data.size || 0,
    items: (data.items || []).map(item => ({
      id: item.id,
      subject: item.subject,
      teaser: stripHtml(item.teaser || ''),
      postTime: item.post_time,
      url: item.view_href,
      board: item.board?.title || item.board?.id || null,
      boardId: item.board?.id || null,
      depth: item.depth,
      isSolution: item.is_solution,
    })),
    cursor: data.next_cursor || null,
  };
}

export async function getThread(topicId) {
  // Get the topic (root message) first
  const topicData = await liql(
    `SELECT id,subject,body,post_time,view_href,board.id,board.title FROM messages WHERE id = '${topicId}'`
  );

  if (!topicData.items?.length) {
    throw new Error(`Topic ${topicId} not found`);
  }

  const topic = topicData.items[0];

  // Get all replies
  const repliesData = await liql(
    `SELECT id,subject,body,post_time,depth,is_solution FROM messages WHERE topic.id = '${topicId}' AND depth > 0 ORDER BY post_time ASC LIMIT 100`
  );

  return {
    id: topic.id,
    subject: topic.subject,
    body: stripHtml(topic.body || ''),
    postTime: topic.post_time,
    url: topic.view_href,
    board: topic.board?.title || null,
    boardId: topic.board?.id || null,
    replies: (repliesData.items || []).map(r => ({
      id: r.id,
      body: stripHtml(r.body || ''),
      postTime: r.post_time,
      depth: r.depth,
      isSolution: r.is_solution,
    })),
  };
}

export async function getPost(messageId) {
  const data = await liql(
    `SELECT id,subject,body,teaser,post_time,view_href,board.id,board.title,depth,is_solution,topic.id FROM messages WHERE id = '${messageId}'`
  );

  if (!data.items?.length) {
    throw new Error(`Message ${messageId} not found`);
  }

  const msg = data.items[0];
  return {
    id: msg.id,
    subject: msg.subject,
    body: stripHtml(msg.body || ''),
    postTime: msg.post_time,
    url: msg.view_href,
    board: msg.board?.title || null,
    boardId: msg.board?.id || null,
    depth: msg.depth,
    isSolution: msg.is_solution,
    topicId: msg.topic?.id || null,
  };
}

export async function listBoards() {
  const data = await liql(
    `SELECT id,title,description,messages.count(*),topics.count(*) FROM boards ORDER BY title ASC LIMIT 100`
  );

  return (data.items || []).map(b => ({
    id: b.id,
    title: b.title,
    description: stripHtml(b.description || ''),
    messageCount: b.messages?.count || 0,
    topicCount: b.topics?.count || 0,
  }));
}

function stripHtml(html) {
  if (!html) return '';

  let text = html;

  // Convert headings
  text = text.replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, level, inner) => {
    const prefix = '#'.repeat(parseInt(level));
    return `\n${prefix} ${strip(inner).trim()}\n`;
  });

  // Convert links
  text = text.replace(/<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_, href, inner) => {
    const linkText = strip(inner).trim();
    if (!linkText || href.startsWith('#') || href.startsWith('javascript:')) return linkText;
    return `[${linkText}](${href})`;
  });

  // Lists
  text = text.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_, inner) => `\n- ${strip(inner).trim()}`);

  // Block elements
  text = text.replace(/<\/?(p|div|br|tr|section)[^>]*>/gi, '\n');

  // Table cells
  text = text.replace(/<\/?(td|th)[^>]*>/gi, ' | ');

  // Bold/italic/code
  text = text.replace(/<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**');
  text = text.replace(/<(em|i)[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*');
  text = text.replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, '`$1`');
  text = text.replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (_, inner) => `\n\`\`\`\n${strip(inner).trim()}\n\`\`\`\n`);

  // Strip scripts/styles/images
  text = text.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '');
  text = text.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '');
  text = text.replace(/<img[^>]*alt="([^"]*)"[^>]*>/gi, '[$1]');
  text = text.replace(/<img[^>]*>/gi, '');

  // Strip remaining tags
  text = strip(text);

  // Decode entities
  text = text
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(parseInt(n)));

  // Normalize whitespace
  text = text.replace(/[ \t]+/g, ' ').replace(/\n[ \t]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

  return text;
}

function strip(html) {
  return html.replace(/<[^>]+>/g, '');
}
