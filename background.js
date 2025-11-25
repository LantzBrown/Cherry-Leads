let uiTabId = null;
let over = false;

chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({ url: chrome.runtime.getURL("popup.html") });
});

chrome.runtime.onInstalled.addListener(() => {
  console.log("🎯 Extension installed");
});

let registeredTabId = null;



// Import Gemini API configuration
const GEMINI_API_KEY = "AIzaSyCNKzu8RIFkLTrt6V1uebN9cPcd59SRbBg";
const GEMINI_MODEL = "gemini-1.5-flash"; // Using stable model with higher rate limits
const GEMINI_API_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_API_KEY}`;

/**
 * Find business owner name using Gemini AI with search grounding
 * Returns object with name and email (if found)
 */
async function findOwnerName(lead) {
  try {
    console.log(`🔍 Finding owner for: ${lead.name}`);

    const contextStr = `
      Business Name: ${lead.name}
      Website: ${lead.website || 'N/A'}
      Google My Business Profile: ${lead.profile || 'N/A'}
      Phone: ${lead.phone || 'N/A'}
      Email: ${lead.email || 'N/A'}
    `;

    const prompt = `
      You are an expert business investigator. Your task is to identify the Owner, Founder, or CEO of the business.

      Business Details:
      ${contextStr}

      Investigation Strategy:
      1.  **Search Grounding**: Use the provided tools to search the web.
      2.  **Target Sources**:
          *   **Official Website**: Look for "About Us", "Team", "Leadership".
          *   **Google Reviews**: Search for reviews mentioning "owner", "manager", or specific names (e.g., "Thanks [Name] for the help").
          *   **Directories**: LinkedIn, Yelp, BBB, Bizapedia.
          *   **Social Media**: Facebook/Instagram bios.
      3.  **Conflict Resolution**: If multiple names appear, prioritize: Website > LinkedIn > News/Reviews.
      
      Requirements:
      *   Find the **First and Last Name**.
      *   If you find an email address for the owner, include it.
      *   If not found, return "Not Found" for name.
      *   Provide the **Source** (URL or specific text like "Google Review").
      *   Assign **Confidence**:
          *   High: Found on official website or LinkedIn owner profile.
          *   Medium: Mentioned in news or multiple directories.
          *   Low: Mentioned in a single review or inferred.

      Return JSON format only:
      \`\`\`json
      {
        "name": "Name",
        "email": "email@example.com",
        "source": "Source URL/Description",
        "confidence": "High/Medium/Low"
      }
      \`\`\`
    `;

    const requestBody = {
      contents: [{
        parts: [{
          text: prompt
        }]
      }],
      tools: [{
        googleSearch: {}
      }],
      generationConfig: {
        temperature: 0.7,
        topK: 40,
        topP: 0.95,
        maxOutputTokens: 1024,
      }
    };

    console.log(`📤 Sending request to Gemini API for ${lead.name}...`);
    console.log(`API URL: ${GEMINI_API_URL}`);

    let response;
    let retries = 0;
    const maxRetries = 3;

    while (retries <= maxRetries) {
      try {
        response = await fetch(GEMINI_API_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(requestBody)
        });

        console.log(`📥 Response status: ${response.status}`);

        // If rate limited (429), retry with exponential backoff
        if (response.status === 429 && retries < maxRetries) {
          const waitTime = Math.pow(2, retries) * 5000; // 5s, 10s, 20s
          console.warn(`⚠️ Rate limited! Retry ${retries + 1}/${maxRetries} after ${waitTime / 1000}s...`);
          await new Promise(r => setTimeout(r, waitTime));
          retries++;
          continue;
        }

        // Break out of retry loop if successful or non-retryable error
        break;

      } catch (fetchError) {
        console.error(`❌ Fetch error for ${lead.name}:`, fetchError);
        if (retries < maxRetries) {
          const waitTime = Math.pow(2, retries) * 5000;
          console.warn(`⚠️ Retrying after ${waitTime / 1000}s...`);
          await new Promise(r => setTimeout(r, waitTime));
          retries++;
          continue;
        }
        return { name: "", email: "" };
      }
    }

    if (!response.ok) {
      const errorText = await response.text();
      console.error(`❌ Gemini API error: ${response.status}`);
      console.error(`Error body:`, errorText);

      // Try to parse error as JSON
      try {
        const errorJson = JSON.parse(errorText);
        console.error(`Parsed error:`, errorJson);
      } catch (e) {
        // Not JSON, already logged as text
      }

      return { name: "", email: "" };
    }

    let data;
    try {
      data = await response.json();
    } catch (parseError) {
      console.error(`❌ Failed to parse response JSON:`, parseError);
      const rawText = await response.text();
      console.error(`Raw response:`, rawText);
      return { name: "", email: "" };
    }
    console.log(`📦 Full Gemini response for ${lead.name}:`, JSON.stringify(data, null, 2));

    const text = data.candidates?.[0]?.content?.parts?.[0]?.text || "";

    if (!text) {
      console.error(`❌ No text in Gemini response for ${lead.name}`);
      return { name: "", email: "" };
    }

    console.log(`📝 Gemini text response for ${lead.name}:`, text);

    // Extract JSON from response - try multiple patterns
    let jsonMatch = text.match(/```json\n([\s\S]*?)\n```/);
    if (!jsonMatch) jsonMatch = text.match(/```\n([\s\S]*?)\n```/);
    if (!jsonMatch) jsonMatch = text.match(/{[\s\S]*}/);

    if (jsonMatch) {
      const jsonStr = jsonMatch[1] || jsonMatch[0];
      console.log(`🔍 Attempting to parse JSON:`, jsonStr);

      try {
        const parsed = JSON.parse(jsonStr);
        console.log(`✅ Parsed JSON:`, parsed);

        const ownerName = parsed.name || "";
        const ownerEmail = parsed.email || "";

        // Only return if it's a real name (not "Not Found")
        if (ownerName && ownerName.toLowerCase() !== "not found") {
          console.log(`✅ Found owner for ${lead.name}: ${ownerName}${ownerEmail ? ` (${ownerEmail})` : ''}`);
          return { name: ownerName, email: ownerEmail };
        } else {
          console.log(`❌ Owner name was "Not Found" or empty for ${lead.name}`);
        }
      } catch (e) {
        console.error(`❌ Failed to parse JSON for ${lead.name}:`, e);
        console.error(`JSON string was:`, jsonStr);
      }
    } else {
      console.log(`❌ No JSON found in response for ${lead.name}`);
    }

    console.log(`❌ No owner found for ${lead.name}`);
    return { name: "", email: "" };

  } catch (error) {
    console.error(`🔥 Error finding owner for ${lead.name}:`, error);
    return { name: "", email: "" };
  }
}


async function scrapeEmailFromWebsite(url, businessWebsite = "") {
  try {
    console.log(`🌐 Fetching ${url} for emails...`);
    let text = "";
    try {
      const controller = new AbortController();
      const id = setTimeout(() => controller.abort(), 15000); // 15s timeout
      const response = await fetch(url, { signal: controller.signal });
      clearTimeout(id);
      text = await response.text();
    } catch (err) {
      console.warn(`⚠️ Fetch failed for ${url}: ${err.message}`);
      return "";
    }

    // Robust regex to find emails (case insensitive via flag)
    const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.(?!jpg|jpeg|png|webp|gif|svg|pdf|css|js)[a-zA-Z]{2,}/gi;

    const matches = text.match(emailRegex);
    if (!matches) {
      console.log(`❌ No emails found on ${url}`);
      return "";
    }

    console.log(`🔍 Found ${matches.length} raw matches on ${url}:`, matches);

    // Extract business domain from website URL
    let businessDomain = "";
    if (businessWebsite) {
      try {
        const urlObj = new URL(businessWebsite);
        businessDomain = urlObj.hostname.replace(/^www\./, "").toLowerCase();
        console.log(`🏢 Business domain: ${businessDomain}`);
      } catch (e) {
        console.warn("Could not parse business website URL");
      }
    }

    // List of allowed personal email providers
    const allowedPersonalDomains = [
      "gmail.com", "yahoo.com", "ymail.com", "outlook.com", "hotmail.com",
      "live.com", "msn.com", "icloud.com", "me.com", "mac.com", "aol.com",
      "proton.me", "protonmail.com", "zoho.com", "zohomail.com", "zoho.eu",
      "gmx.com", "gmx.de", "mail.com", "web.de", "hey.com", "fastmail.com",
      "tutanota.com", "inbox.com", "lycos.com", "hushmail.com", "hush.com",
      "runbox.com", "startmail.com", "juno.com", "mailfence.com", "usa.com",
      "europe.com", "asia.com", "freenet.de", "t-online.de", "laposte.net",
      "orange.fr", "wanadoo.fr", "libero.it", "tiscali.it", "virgilio.it",
      "seznam.cz", "volny.cz", "wp.pl", "o2.pl", "onet.pl", "interia.pl",
      "ukr.net", "bluewin.ch", "ziggo.nl", "xs4all.nl", "bol.com.br",
      "terra.com.br", "uol.com.br", "hotmail.com.mx", "live.com.mx",
      "mail.sa", "webmail.co.za", "vodamail.co.za", "qq.com", "163.com",
      "126.com", "sina.com", "sohu.com", "yeah.net", "foxmail.com",
      "daum.net", "naver.com", "hanmail.net", "rediffmail.com", "mail.ru",
      "yandex.ru", "yandex.com", "rambler.ru", "bk.ru", "list.ru", "inbox.ru"
    ];

    // Exact exclusion list from user requirements
    const excludedPatterns = [
      "user@domain.com",
      "email@domain.com",
      "example@mysite.com",
      "support@yourbrand.com",
      "example@example.com",
      "wixpress.com",
      "filler@godaddy.com",
      "your@email.com",
      "john@doe.com",
      "name@domain.com",
      "name@example.com",
      "mopro.com",
      "sentry.io",
      "AI@Meta.Learn"
    ];

    // Specific emails to always exclude
    const excludedEmails = [
      "user@domain.com", "email@domain.com", "example@mysite.com",
      "support@yourbrand.com", "example@example.com", "filler@godaddy.com",
      "your@email.com", "john@doe.com", "name@domain.com", "name@example.com"
    ];

    const validEmails = matches.filter(email => {
      const lowerEmail = email.toLowerCase();

      // Check if it's in the excluded list
      if (excludedEmails.some(excluded => lowerEmail === excluded.toLowerCase())) {
        console.log(`🚫 Excluded placeholder email: ${email}`);
        return false;
      }

      // Check if email contains any excluded pattern
      if (excludedPatterns.some(pattern => lowerEmail.includes(pattern.toLowerCase()))) {
        console.log(`🚫 Excluded pattern match: ${email}`);
        return false;
      }

      // Extract domain from email
      const emailDomain = lowerEmail.split('@')[1];

      if (!emailDomain) {
        console.log(`🚫 Invalid email format: ${email}`);
        return false;
      }

      // Accept if from business domain - improved matching
      if (businessDomain) {
        // Check if email domain matches or is subdomain of business domain
        if (emailDomain === businessDomain ||
          emailDomain.endsWith('.' + businessDomain) ||
          businessDomain.includes(emailDomain)) {
          console.log(`✅ Business domain email: ${email} (business: ${businessDomain})`);
          return true;
        }
      }

      // Accept if from allowed personal email provider
      if (allowedPersonalDomains.includes(emailDomain)) {
        console.log(`✅ Personal email provider: ${email}`);
        return true;
      }

      // Reject all other domains
      console.log(`🚫 Rejected non-business/non-personal domain: ${email} (domain: ${emailDomain}, business: ${businessDomain || 'N/A'})`);
      return false;
    });

    // Return unique emails joined by comma
    const uniqueEmails = [...new Set(validEmails)];
    console.log(`✅ Final valid emails for ${url}:`, uniqueEmails);

    return uniqueEmails.join(", ");

  } catch (error) {
    console.error(`🔥 Critical error scraping ${url}:`, error);
    return "";
  }
}










chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "fetchHTML") {
    fetch(msg.url)
      .then(res => res.text())
      .then(html => sendResponse({ html }))
      .catch(err => sendResponse({ error: err.toString() }));
    return true; // keep channel open for async
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {


  if (message.action === "resetAndReturn") {

    console.log("START OVER MESSAGE RECIEVED");
    // Clear saved leads
    chrome.storage.local.clear(() => {
      console.log("🧹 Leads reset from storage");
    });

    // Close the Google Maps tab
    if (sender.tab?.id) {
      chrome.tabs.remove(sender.tab.id);
    }

    // Return to popup.html tab (UI tab)
    if (uiTabId !== null) {
      chrome.tabs.update(uiTabId, {
        active: true,
        url: chrome.runtime.getURL("popup.html")
      });
    } else {
      // Fallback: open new UI tab
      chrome.tabs.create({ url: chrome.runtime.getURL("popup.html") });
    }
  }


  if (message.action === "registerTab") {
    registeredTabId = sender.tab?.id;
  }

  if (message.action === "registerUITab") {
    if (sender.tab?.id) {
      uiTabId = sender.tab.id;
      console.log("✅ UI tab registered:", uiTabId);
    }
  }

  if (message.action === "openMaps") {
    chrome.tabs.create({ url: message.url }, (tab) => {
      const tabId = tab.id;

      // Wait for the page to fully load before injecting
      chrome.tabs.onUpdated.addListener(function listener(updatedTabId, info) {
        if (updatedTabId === tabId && info.status === 'complete') {
          chrome.tabs.onUpdated.removeListener(listener);

          // Inject our scripts programmatically (not via manifest)
          chrome.scripting.executeScript({
            target: { tabId: tabId },
            files: ["maps.js"]
          }, () => {
            console.log("✅ Cherry Leads maps.js injected");
          });
        }
      });
    });
  }

  if (message.action === "doneCollecting") {
    // Only respond to messages from Cherry Leads
    if (message.extensionId !== 'cherry-leads-v1') {
      console.log("⚠️ Ignoring doneCollecting from different extension");
      return;
    }

    console.log("✅ Received 'doneCollecting' from Cherry Leads");

    const openPopup = () => {
      chrome.tabs.create({ url: chrome.runtime.getURL("popup.html") }, (tab) => {
        uiTabId = tab.id;
        // Delay sending message until content script loads
        setTimeout(() => {
          chrome.tabs.sendMessage(uiTabId, { action: "showSpreadsheet" });
        }, 1500);
      });
    };

    if (uiTabId !== null) {
      chrome.tabs.get(uiTabId, (tab) => {
        if (chrome.runtime.lastError || !tab) {
          // Tab doesn't exist anymore
          openPopup();
        } else {
          // Tab exists, update it
          chrome.tabs.update(uiTabId, { active: true }, () => {
            chrome.tabs.sendMessage(uiTabId, { action: "showSpreadsheet" });
          });
        }
      });
    } else {
      openPopup();
    }
  }

  if (message.action === "reset") {
    over = true;
    console.log("setting it to true");
    chrome.storage.local.clear(() => {
      console.log("🧹 Storage cleared");
    });

    chrome.tabs.query({}, (tabs) => {
      tabs.forEach((tab) => {
        if (tab.url?.includes("google.com/maps")) {
          chrome.tabs.remove(tab.id);
        }
      });
    });

    if (uiTabId !== null) {
      chrome.tabs.update(uiTabId, { url: chrome.runtime.getURL("popup.html") });
    }
  }

  if (message.action === "addEmails") {
    console.log("🔍 Starting email scraping...");
    over = false;
    chrome.storage.local.get("leads", async ({ leads }) => {
      const updatedLeads = [];



      for (const [index, lead] of leads.entries()) {
        console.log(over)

        let email = "";

        if (lead.website) {
          email = await scrapeEmailFromWebsite(lead.website, lead.website);
        }

        lead.email = email;
        updatedLeads.push(lead);

        if (over) {
          console.warn("❌ Process cancelled");
          return;
        }
        // ✅ Always update progress — even on timeout or skip
        chrome.runtime.sendMessage({
          action: "updateProgress",
          current: index + 1,
          total: leads.length
        });
      }

      console.log("checked all leads");
      console.log(leads);


      chrome.storage.local.set({ leads: updatedLeads }, () => {
        if (uiTabId !== null) {
          chrome.tabs.sendMessage(uiTabId, { action: "showSpreadsheet", leads: leads });
        }
      });
      //chrome.tabs.sendMessage(uiTabId, { action: "showSpreadsheet", leads: leads });
      console.log("✅ All emails checked and saved");
    });
  }

  if (message.action === "findOwners") {
    console.log("👤 Starting owner name extraction...");
    over = false;
    chrome.storage.local.get("leads", async ({ leads }) => {

      if (!leads || leads.length === 0) {
        console.error("❌ No leads found in storage!");
        return;
      }

      console.log(`📊 Found ${leads.length} leads to process`);

      for (const [index, lead] of leads.entries()) {
        console.log(over);

        if (over) {
          console.warn("❌ Process cancelled");
          return;
        }

        // Skip if already has owner
        if (lead.owner) {
          console.log(`⏭️ Skipping ${lead.name} - already has owner: ${lead.owner}`);
          continue;
        }

        console.log(`🔄 Processing ${index + 1}/${leads.length}: ${lead.name}`);
        console.log(`   Website: ${lead.website || 'N/A'}`);
        console.log(`   Profile: ${lead.profile || 'N/A'}`);

        // Find owner using Gemini AI
        const ownerResult = await findOwnerName(lead);

        console.log(`📝 Owner result for ${lead.name}:`, ownerResult);

        // Set owner name
        lead.owner = ownerResult.name || "";

        // Add owner email to email column if found and not already present
        if (ownerResult.email) {
          const existingEmails = lead.email ? lead.email.split(', ').map(e => e.trim().toLowerCase()) : [];
          const ownerEmailLower = ownerResult.email.toLowerCase();

          if (!existingEmails.includes(ownerEmailLower)) {
            lead.email = lead.email ? `${lead.email}, ${ownerResult.email}` : ownerResult.email;
            console.log(`📧 Added owner email to ${lead.name}: ${ownerResult.email}`);
          } else {
            console.log(`📧 Owner email already in list for ${lead.name}`);
          }
        }

        // Save immediately after each lead
        console.log(`💾 Saving leads to storage...`);
        await new Promise(resolve => {
          chrome.storage.local.set({ leads }, () => {
            console.log(`✅ Saved to storage, updating UI...`);
            // Update UI immediately
            if (uiTabId !== null) {
              chrome.tabs.sendMessage(uiTabId, { action: "showSpreadsheet", leads: leads });
            } else {
              console.warn("⚠️ No uiTabId - cannot update UI");
            }
            resolve();
          });
        });

        // Update progress
        chrome.runtime.sendMessage({
          action: "updateProgress",
          current: index + 1,
          total: leads.length
        });

        // Delay to avoid API rate limits (reduced to 2s for faster processing)
        await new Promise(r => setTimeout(r, 2000));
      }

      console.log("✅ All owner names checked and saved");
      console.log("Final leads:", leads);
    });
  }
});
