function doPost(e) {
  try {
    const post = e && e.postData;
    if (
      !post ||
      e.queryString ||
      typeof post.type !== 'string' ||
      post.type.split(';')[0].trim().toLowerCase() !== 'application/json' ||
      !Number.isInteger(post.length) ||
      post.length < 1 ||
      post.length > 16384 ||
      typeof post.contents !== 'string' ||
      post.contents.length > 16384
    ) {
      return jsonResult_(false);
    }

    const request = JSON.parse(post.contents);
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
      return jsonResult_(false);
    }
    const expected = PropertiesService.getScriptProperties().getProperty(
      'MAIL_APPS_SCRIPT_SECRET'
    );
    if (!secretsMatch_(request.secret, expected)) {
      return jsonResult_(false);
    }

    if (
      Object.keys(request).length !== 5 ||
      !isRecipient_(request.to) ||
      (request.subject !== 'Your verification code' &&
        request.subject !== 'Your Print It password reset code') ||
      typeof request.text !== 'string' ||
      !request.text.trim() ||
      request.text.length > 512 ||
      typeof request.html !== 'string' ||
      !request.html.trim() ||
      request.html.length > 8192
    ) {
      return jsonResult_(false);
    }

    MailApp.sendEmail({
      to: request.to,
      subject: request.subject,
      body: request.text,
      htmlBody: request.html,
      name: 'Print It',
    });
    return jsonResult_(true);
  } catch {
    // Return a generic result even if Google includes request data in an error.
    return jsonResult_(false);
  }
}

function isRecipient_(value) {
  if (typeof value !== 'string' || value.length > 254 || /\s/.test(value)) {
    return false;
  }
  const mailbox = /^[a-z0-9!#$%&'*+\/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+\/=?^_`{|}~-]+)*@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
  return value.indexOf('@') <= 64 && mailbox.test(value);
}

function secretsMatch_(provided, expected) {
  if (
    typeof provided !== 'string' ||
    !expected ||
    provided.length !== 64 ||
    expected.length !== 64 ||
    !/^[0-9a-f]{64}$/.test(expected)
  ) {
    return false;
  }
  let difference = 0;
  for (let i = 0; i < 64; i++) {
    difference |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return difference === 0;
}

function jsonResult_(ok) {
  return ContentService.createTextOutput(JSON.stringify({ ok })).setMimeType(
    ContentService.MimeType.JSON
  );
}
