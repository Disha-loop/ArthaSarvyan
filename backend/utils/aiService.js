const Groq = require('groq-sdk');

const getGroq = () => {
  if (!process.env.GROQ_API_KEY) throw new Error('Groq API key not configured. Add GROQ_API_KEY to your .env file.');
  return new Groq({ apiKey: process.env.GROQ_API_KEY });
};

exports.askGemini = async (systemPrompt, userMessage, history = []) => {
  const groq = getGroq();

  const messages = [{ role: 'system', content: systemPrompt }];

  for (const h of history) {
    messages.push({ role: h.role === 'assistant' ? 'assistant' : 'user', content: h.message });
  }

  messages.push({ role: 'user', content: userMessage });

  const response = await groq.chat.completions.create({
    model: 'llama-3.1-8b-instant',
    messages,
    max_tokens: 1024,
    temperature: 0.7
  });

  return response.choices[0].message.content;
};

exports.decodeInsurancePolicy = async (coverageDetails, policyName) => {
  const prompt = `You are an insurance expert. Convert this insurance policy coverage into plain English with exactly 3 sections:
WHAT IT COVERS: (bullet points)
WHAT IT DOES NOT COVER: (bullet points)
HOW TO CLAIM: (step by step)

Policy: ${policyName}
Coverage Details: ${coverageDetails}`;

  return await exports.askGemini('You are an insurance expert.', prompt);
};

exports.generateFinancialNarrative = async (context) => {
  const prompt = `Based on this financial data, write a 2-sentence plain English summary of this person's financial health this month: ${JSON.stringify(context)}`;
  return await exports.askGemini('You are a financial advisor.', prompt);
};

exports.analyzePolicyDocument = async (policyText) => {
  const groq = getGroq();
  const systemPrompt = `You are a strict legal financial advisor specializing in insurance. Your job is to analyze the provided insurance policy document text and extract critical information.
You MUST output ONLY a valid JSON object matching the exact structure below. Do not include any markdown formatting, conversational text, or code blocks outside the JSON.

{
  "score": 85,
  "summary": "A brief 2-sentence summary of the policy.",
  "risks": ["Risk 1", "Risk 2"],
  "suggestions": ["Suggestion 1", "Suggestion 2"],
  "what_is_covered": ["Covered item 1", "Covered item 2"],
  "what_is_not_covered": ["Exclusion 1", "Exclusion 2"],
  "hidden_conditions": ["Hidden condition 1", "Hidden condition 2"],
  "important_terms": [
    {"term": "Term 1", "definition": "Definition 1"}
  ]
}

Focus heavily on finding hidden conditions, waiting periods, pre-existing disease clauses, and claim rejection scenarios.`;

  const messages = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: policyText }
  ];

  try {
    const response = await groq.chat.completions.create({
      model: 'llama-3.1-8b-instant',
      messages,
      max_tokens: 2000,
      temperature: 0.1,
      response_format: { type: "json_object" }
    });

    let content = response.choices[0].message.content;
    try {
      return JSON.parse(content);
    } catch (parseError) {
      console.error('Failed to parse JSON from AI response', content);
      return { error: "Failed to parse AI response." };
    }
  } catch (error) {
    console.error('AI analysis error:', error);
    throw error;
  }
};

exports.chatWithPolicy = async (policyText, userMessage, history = []) => {
  const systemPrompt = `You are an expert insurance advisor. Answer the user's question STRICTLY based on the provided policy document. 
If the answer is not in the document, state clearly that the document does not mention it. Do not invent coverage.

Policy Document:
${policyText}`;

  return await exports.askGemini(systemPrompt, userMessage, history);
};

exports.comparePolicies = async (policyText1, policyText2) => {
  const groq = getGroq();
  const systemPrompt = `You are a strict legal financial advisor. Your job is to compare two insurance policy documents and output a structured JSON analysis.
You MUST output ONLY a valid JSON object matching the exact structure below. Do not include markdown formatting or conversational text outside the JSON.

{
  "policy1": {
    "score": 80,
    "pros": ["Pro 1", "Pro 2"],
    "cons": ["Con 1", "Con 2"]
  },
  "policy2": {
    "score": 60,
    "pros": ["Pro 1", "Pro 2"],
    "cons": ["Con 1", "Con 2"]
  },
  "winner": 1,
  "summary": "A 2-sentence summary explaining why one is better than the other based on exclusions and coverage."
}

Focus heavily on comparing hidden conditions, waiting periods, pre-existing disease clauses, and claim rejection scenarios.`;

  const messages = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: `--- POLICY 1 ---\n${policyText1}\n\n--- POLICY 2 ---\n${policyText2}` }
  ];

  try {
    const response = await groq.chat.completions.create({
      model: 'llama-3.1-8b-instant',
      messages,
      max_tokens: 2000,
      temperature: 0.1,
      response_format: { type: "json_object" }
    });

    let content = response.choices[0].message.content;
    try {
      return JSON.parse(content);
    } catch (parseError) {
      console.error('Failed to parse JSON from AI response', content);
      return { error: "Failed to parse AI response." };
    }
  } catch (error) {
    console.error('AI comparison error:', error);
    throw error;
  }
};
