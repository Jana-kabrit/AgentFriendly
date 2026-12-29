export const metadata = {
  title: "Example Shop",
  description: "A small shop that shows what AgentFriendly does.",
};

/** People get this page as HTML. The middleware converts it to markdown for agents. */
export default function HomePage() {
  return (
    <main>
      <h1>Example Shop</h1>
      <p>Agents get this page as markdown, with the same content.</p>
      <h2>For developers</h2>
      <ul>
        <li>
          <a href="/llms.txt">llms.txt</a> lists what the shop offers to agents
        </li>
        <li>
          <a href="/api/products?query=laptop">The products API</a> tells you who is asking
        </li>
      </ul>
    </main>
  );
}
