const targetUrl = 'http://localhost:3000';

const endpointsToCrawl = [
  '/',
  '/men',
  '/women',
  '/kids',
  '/about-us',
  '/api/catalog/products', // Example API endpoint
];

// Some common bot User-Agents
const botUserAgents = [
  'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  'Python-urllib/3.8',
  'PostmanRuntime/7.29.0',
  'Demo-Scraper-Bot/1.0',
  'curl/7.68.0'
];

async function crawl() {
  console.log('🤖 Starting demo bot crawler...');
  console.log(`Targeting: ${targetUrl}\n`);

  for (let i = 0; i < 20; i++) {
    // Pick a random endpoint and user agent
    const endpoint = endpointsToCrawl[Math.floor(Math.random() * endpointsToCrawl.length)];
    const userAgent = botUserAgents[Math.floor(Math.random() * botUserAgents.length)];
    const url = `${targetUrl}${endpoint}`;

    console.log(`[Request ${i + 1}] GET ${url}`);
    console.log(`  User-Agent: ${userAgent}`);

    const startTime = Date.now();
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          'User-Agent': userAgent,
          'Accept': 'text/html,application/json',
          // Bots often lack proper language or encoding headers
        }
      });

      const latency = Date.now() - startTime;
      console.log(`  Status: ${response.status} ${response.statusText} (${latency}ms)`);
      
      // If the bot detector blocks the request, it might return 403 Forbidden or 429 Too Many Requests
      if (response.status === 403 || response.status === 429) {
        console.log(`  🚨 BLOCKED BY BOT DETECTOR!`);
      }

    } catch (error) {
      console.error(`  ❌ Error fetching: ${error.message}`);
    }

    console.log('--------------------------------------------------');
    
    // Bots usually make rapid requests, but let's add a small random delay 
    // to simulate crawling behavior without overwhelming it immediately
    const delay = Math.floor(Math.random() * 500) + 100; // 100ms to 600ms
    await new Promise(resolve => setTimeout(resolve, delay));
  }

  console.log('\n🏁 Crawler finished!');
}

crawl();
