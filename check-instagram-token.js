
require("dotenv").config();

const token = process.env.INSTAGRAM_ACCESS_TOKEN;

async function checkInstagramToken() {
  if (!token) {
    console.log("❌ INSTAGRAM_ACCESS_TOKEN not found in .env");
    return;
  }

  console.log("Token loaded: YES");
  console.log("Token length:", token.length);
  console.log("Contains whitespace:", /\s/.test(token));
  console.log("Checking with Instagram Login API...");

  try {
    const response = await fetch(
      "https://graph.instagram.com/me?fields=user_id,username",
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json"
        }
      }
    );

    const data = await response.json();

    console.log("HTTP status:", response.status);

    if (response.ok && data.user_id) {
      console.log("✅ TOKEN VALID");
      console.log("Instagram User ID:", data.user_id);
      console.log("Username:", data.username || "Not returned");
    } else {
      console.log("❌ TOKEN INVALID OR API REQUEST FAILED");
      console.log("Meta error:", data.error?.message || JSON.stringify(data));
      console.log("Error code:", data.error?.code || "Not provided");
      console.log("Error type:", data.error?.type || "Not provided");
    }
  } catch (error) {
    console.log("Connection error:", error.message);
  }
}

checkInstagramToken();
