const { logWarning } = require("../../utils/log");

const TIMEOUT_IN_MS = 5000;
const MAX_ANSWER_LENGTH = 100000;
const TAG_NAME = /^[a-z_][a-z0-9_]*$/i;
const NO_TAGS = { tags: [], blockTags: [] };

const isListOfStrings = (value) => {
  return Array.isArray(value) && value.every(name => typeof name === "string");
}

const tagNames = (names) => {
  return names.filter(name => TAG_NAME.test(name));
}

const fetchAnswer = async (endpoint) => {
  const response = await fetch(`${endpoint}/api/v1/liquid_tags.json`, {
    signal: AbortSignal.timeout(TIMEOUT_IN_MS),
    redirect: "error"
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const answer = await response.text();
  if (answer.length > MAX_ANSWER_LENGTH) {
    throw new Error("answer too long");
  }

  return JSON.parse(answer);
}

module.exports = async (endpoint) => {
  try {
    const { tags, block_tags: blockTags } = await fetchAnswer(endpoint);

    if (!isListOfStrings(tags) || !isListOfStrings(blockTags)) {
      throw new Error("unexpected answer");
    }

    return { tags: tagNames(tags), blockTags: tagNames(blockTags) };
  } catch (e) {
    logWarning(`could not fetch the Liquid tags from Eventmaker (${e.message}), validating against the bundled list only`);
    return NO_TAGS;
  }
}
