const crypto = require("crypto");

const {
  getInstagramPostLink,
  claimInstagramComment,
  updateInstagramCommentStatus
} = require("./database");

const API_VERSION = process.env.META_GRAPH_API_VERSION || "v27.0";

function secureEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));

  return left.length === right.length &&
    crypto.timingSafeEqual(left, right);
}

// Meta callback verification.
function verifyInstagramWebhook(req, res) {
  const mode = req.query["hub.mode"] || req.query["hub_mode"];
  const token = req.query["hub.verify_token"] || req.query["hub_verify_token"];
  const challenge = req.query["hub.challenge"] || req.query["hub_challenge"];
  const expectedToken = process.env.META_WEBHOOK_VERIFY_TOKEN;

  if (!expectedToken) {
    return res.status(503).send("Webhook verification is not configured.");
  }

  if (mode === "subscribe" && token && secureEqual(token, expectedToken)) {
    console.log("[Webhook] Meta verification successful.");
    return res.status(200).type("text/plain").send(String(challenge || ""));
  }

  console.warn("[Webhook] Verification rejected.");
  return res.sendStatus(403);
}

// Validate the signature of Meta's POST event.
function verifyMetaSignature(req) {
  const secret = process.env.META_APP_SECRET;
  const signature = req.get("X-Hub-Signature-256");

  if (!secret || !signature || !Buffer.isBuffer(req.rawBody)) {
    return false;
  }

  const expected = "sha256=" + crypto
    .createHmac("sha256", secret)
    .update(req.rawBody)
    .digest("hex");

  return secureEqual(signature.toLowerCase(), expected);
}

function containsLinkKeyword(text) {
  return /(^|[^\p{L}\p{N}])link([^\p{L}\p{N}]|$)/iu.test(
    String(text || "")
  );
}

// Send one permitted private reply to the comment.
async function sendPrivateReply(commentId, product) {
  const token = process.env.INSTAGRAM_ACCESS_TOKEN;
  const instagramId = process.env.INSTAGRAM_USER_ID;

  if (!token || !instagramId) {
    throw new Error("Instagram credentials are missing.");
  }

  const message =
    `Hey! Thanks for checking out ${product.productName || "this product"}! 🛍️\n\n` +
    `Here is your direct product link:\n${product.productUrl}\n\n` +
    `— S-Brand automated reply`;

  const response = await fetch(
    `https://graph.instagram.com/${API_VERSION}/${instagramId}/messages`,
    {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        recipient: {
          comment_id: String(commentId)
        },
        message: {
          text: message
        }
      })
    }
  );

  const responseText = await response.text();

  let data;
  try {
    data = JSON.parse(responseText);
  } catch {
    data = { raw: responseText };
  }

  if (!response.ok || data.error) {
    throw new Error(
      `Instagram private reply failed (${response.status}): ${JSON.stringify(data)}`
    );
  }

  return data;
}

// Process one incoming comment.
async function processComment(entry, change) {
  const value = change.value || {};

  const commentId = value.id || value.comment_id;
  const mediaId = value.media?.id || value.media_id;
  const commentText = value.text || value.message || "";

  if (!commentId || !mediaId) return;

  // Do not respond to comments posted by our own account.
  const commenterId = value.from?.id;

  if (
    commenterId &&
    String(commenterId) === String(process.env.INSTAGRAM_USER_ID)
  ) {
    return;
  }

  if (!containsLinkKeyword(commentText)) return;

  // Only handle comments on products mapped by our autopilot.
  const product = await getInstagramPostLink(mediaId);

  if (!product || !product.productUrl) {
    console.log(`[Webhook] No product mapping for media ${mediaId}.`);
    return;
  }

  // Keep reply sending disabled until Meta setup is verified.
  if (
    String(process.env.META_ENABLE_PRIVATE_REPLIES).toLowerCase() !== "true"
  ) {
    console.log(
      `[Webhook TEST] LINK comment detected for ${product.productName}. DM disabled.`
    );
    return;
  }

  // Reserve the comment ID to prevent duplicate replies.
  const claimed = await claimInstagramComment(commentId, mediaId);

  if (!claimed) {
    console.log(`[Webhook] Duplicate comment ignored: ${commentId}`);
    return;
  }

  try {
    const result = await sendPrivateReply(commentId, product);

    await updateInstagramCommentStatus(commentId, "sent", {
      messageId: result.message_id || null
    });

    console.log(
      `[Webhook] Product link DM sent for ${product.productName}.`
    );
  } catch (error) {
    await updateInstagramCommentStatus(commentId, "failed", {
      errorMessage: String(error.message).slice(0, 500)
    });

    console.error("[Webhook] Private reply failed:", error.message);
  }
}

// Main Instagram event receiver.
async function receiveInstagramWebhook(req, res) {
  if (!process.env.META_APP_SECRET) {
    return res.status(503).send("Webhook app secret is not configured.");
  }

  if (!verifyMetaSignature(req)) {
    console.warn("[Webhook] Invalid event signature rejected.");
    return res.sendStatus(401);
  }

  const payload = req.body;

  if (!payload || payload.object !== "instagram") {
    return res.sendStatus(200);
  }

  try {
    for (const entry of payload.entry || []) {
      for (const change of entry.changes || []) {
        if (change.field !== "comments") continue;

        try {
          await processComment(entry, change);
        } catch (error) {
          console.error("[Webhook] Comment processing error:", error.message);
        }
      }
    }

    return res.sendStatus(200);
  } catch (error) {
    console.error("[Webhook] Event processing error:", error.message);
    return res.sendStatus(500);
  }
}

module.exports = {
  verifyInstagramWebhook,
  receiveInstagramWebhook
};