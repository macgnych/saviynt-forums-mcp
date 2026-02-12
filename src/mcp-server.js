import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { searchForums, getThread, getPost, listBoards } from './khoros.js';

const server = new McpServer({
  name: 'saviynt-forums',
  version: '1.0.0',
});

server.tool(
  'search_forums',
  'Search the Saviynt Community Forums. Returns matching posts with subject, teaser, URL, and board.',
  {
    query: z.string().describe('Search query (e.g. "REST connector timeout", "certification campaign error")'),
    board: z.string().optional().describe('Filter by board ID (e.g. "iga", "saviynt_kb", "technical-faq"). Use list_boards to see available boards.'),
    limit: z.number().optional().default(20).describe('Max results (default: 20, max: 50)'),
  },
  async ({ query, board, limit }) => {
    try {
      const result = await searchForums(query, board, Math.min(limit, 50));

      if (result.count === 0) {
        return { content: [{ type: 'text', text: `No forum posts found for "${query}"${board ? ` in board "${board}"` : ''}.` }] };
      }

      let text = `## Forum Results for "${query}"${board ? ` (board: ${board})` : ''} — ${result.count} matches\n\n`;

      for (const item of result.items) {
        text += `### ${item.subject}`;
        if (item.isSolution) text += ' [SOLUTION]';
        text += '\n';
        text += `**Board:** ${item.board || 'Unknown'} | **Posted:** ${item.postTime || 'Unknown'}`;
        if (item.depth > 0) text += ` | *Reply*`;
        text += '\n';
        if (item.teaser) text += `${item.teaser}\n`;
        text += `**URL:** ${item.url} | **ID:** ${item.id}\n\n`;
      }

      return { content: [{ type: 'text', text }] };
    } catch (err) {
      return { content: [{ type: 'text', text: `Search error: ${err.message}` }], isError: true };
    }
  }
);

server.tool(
  'get_thread',
  'Get a full forum thread with all replies. Use the topic ID from search results.',
  {
    topic_id: z.string().describe('Topic/message ID (e.g. "220992")'),
  },
  async ({ topic_id }) => {
    try {
      const thread = await getThread(topic_id);

      let text = `# ${thread.subject}\n`;
      text += `**Board:** ${thread.board || 'Unknown'} | **Posted:** ${thread.postTime || 'Unknown'}\n`;
      text += `**URL:** ${thread.url}\n\n`;
      text += `---\n\n${thread.body}\n`;

      if (thread.replies.length > 0) {
        text += `\n---\n\n## Replies (${thread.replies.length})\n\n`;
        for (const reply of thread.replies) {
          text += `### Reply`;
          if (reply.isSolution) text += ' [ACCEPTED SOLUTION]';
          text += ` — ${reply.postTime || 'Unknown'}\n\n`;
          text += `${reply.body}\n\n---\n\n`;
        }
      }

      if (text.length > 50000) {
        text = text.substring(0, 50000) + '\n\n---\n*Content truncated at 50,000 characters.*';
      }

      return { content: [{ type: 'text', text }] };
    } catch (err) {
      return { content: [{ type: 'text', text: `Thread fetch error: ${err.message}` }], isError: true };
    }
  }
);

server.tool(
  'get_post',
  'Get a single forum post by ID with full body content.',
  {
    message_id: z.string().describe('Message ID (e.g. "221143")'),
  },
  async ({ message_id }) => {
    try {
      const post = await getPost(message_id);

      let text = `# ${post.subject}\n`;
      text += `**Board:** ${post.board || 'Unknown'} | **Posted:** ${post.postTime || 'Unknown'}`;
      if (post.isSolution) text += ' | **[SOLUTION]**';
      if (post.depth > 0) text += ` | *Reply to topic ${post.topicId}*`;
      text += '\n';
      text += `**URL:** ${post.url}\n\n---\n\n`;
      text += post.body;

      return { content: [{ type: 'text', text }] };
    } catch (err) {
      return { content: [{ type: 'text', text: `Post fetch error: ${err.message}` }], isError: true };
    }
  }
);

server.tool(
  'list_boards',
  'List all available boards in the Saviynt Community Forums with topic/message counts.',
  {},
  async () => {
    try {
      const boards = await listBoards();

      if (boards.length === 0) {
        return { content: [{ type: 'text', text: 'No boards found. Session may have expired.' }] };
      }

      let text = `## Saviynt Forum Boards (${boards.length})\n\n`;
      text += '| Board | ID | Topics | Messages |\n|-------|-----|--------|----------|\n';
      for (const b of boards) {
        text += `| ${b.title} | \`${b.id}\` | ${b.topicCount} | ${b.messageCount} |\n`;
      }

      return { content: [{ type: 'text', text }] };
    } catch (err) {
      return { content: [{ type: 'text', text: `Board list error: ${err.message}` }], isError: true };
    }
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
