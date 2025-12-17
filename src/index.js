// formative-web-email-worker

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const jsonResponse = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...corsHeaders,
    },
  });

const escapeHtml = (str = "") =>
  String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

export default {
  async fetch(request, env) {
    // Handle CORS preflight
    if (request.method === "OPTIONS") {
      return new Response("ok", { headers: corsHeaders });
    }

    if (request.method !== "POST") {
      return jsonResponse({ error: "Method not allowed" }, 405);
    }

    let payload;
    try {
      payload = await request.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON payload" }, 400);
    }

    const {
      name,
      email,
      topic = "",
      message,
      source = "",
      marketingConsent = false,
      recaptchaToken,
    } = payload || {};

    // Basic required fields
    if (!name || !email || !message || !recaptchaToken) {
      return jsonResponse(
        { error: "Missing required fields: name, email, message, recaptchaToken." },
        400
      );
    }

    // Verify reCAPTCHA with Google
    const verifyResp = await fetch(
      "https://www.google.com/recaptcha/api/siteverify",
      {
        method: "POST",
        body: new URLSearchParams({
          secret: env.RECAPTCHA_SECRET_KEY,
          response: recaptchaToken,
        }),
      }
    );

    if (!verifyResp.ok) {
      return jsonResponse(
        { error: "Unable to verify reCAPTCHA at this time." },
        502
      );
    }

    const verifyData = await verifyResp.json();
    if (!verifyData.success || (typeof verifyData.score === "number" && verifyData.score < 0.4)) {
      return jsonResponse(
        { error: "reCAPTCHA verification failed. Please try again." },
        400
      );
    }

    // Build safe HTML email
    const safeName = escapeHtml(name);
    const safeEmail = escapeHtml(email);
    const safeTopic = escapeHtml(topic);
    const safeSource = escapeHtml(source);
    const safeMessage = escapeHtml(message).replace(/\n/g, "<br>");

    const html = `
      <h2>New Contact Form Submission</h2>
      <p><strong>Name:</strong> ${safeName}</p>
      <p><strong>Email:</strong> ${safeEmail}</p>
      <p><strong>Topic:</strong> ${safeTopic || "(not specified)"}</p>
      <p><strong>Source:</strong> ${safeSource || "(not specified)"}</p>
      <p><strong>Marketing consent:</strong> ${marketingConsent ? "Yes" : "No"}</p>
      <p><strong>Message:</strong></p>
      <p>${safeMessage}</p>
    `;

    // Send email via Resend
    const resendResp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: env.EMAIL_FROM,
        to: env.EMAIL_TO,
        reply_to: safeEmail,
        subject: "New contact form submission – FORMATIVE Web Solutions",
        html,
      }),
    });

    if (!resendResp.ok) {
      const errorText = await resendResp.text().catch(() => "");
      return jsonResponse(
        {
          error: "Failed to send email via Resend.",
          details: errorText || undefined,
        },
        502
      );
    }

    return jsonResponse({ ok: true });
  },
};