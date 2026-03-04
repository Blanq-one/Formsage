/**
 * AI Provider Module
 * Handles optional AI-assisted suggestions using free-tier LLMs
 * 
 * Security Notes:
 * - AI is disabled by default
 * - All requests are stateless and ephemeral
 * - No data is stored on external servers
 * - Responses require preview before use
 * - Rate limited to prevent abuse
 * 
 * Architecture:
 * - Batch mode: All fields sent in ONE API call, parsed from JSON response
 * - Single mode: Kept as fallback for individual field requests
 */

import { loadApiKey, loadSettings } from '../profile/storage.js';
import { checkRateLimit, recordRequest, formatWaitTime } from './rate-limiter.js';

// API Endpoints
const ENDPOINTS = {
    groq: 'https://api.groq.com/openai/v1/chat/completions',
    openrouter: 'https://openrouter.ai/api/v1/chat/completions'
};

// Default models (free tier compatible, production-grade)
const MODELS = {
    groq: 'llama-3.3-70b-versatile',
    openrouter: 'google/gemini-2.0-flash-exp:free'
};

/**
 * Check if AI is enabled in settings
 * @returns {Promise<boolean>}
 */
export async function isAiEnabled() {
    const settings = await loadSettings();
    return settings.aiEnabled === true;
}

/**
 * Get the configured AI provider
 * @returns {Promise<string>}
 */
export async function getProvider() {
    const settings = await loadSettings();
    return settings.aiProvider || 'groq';
}

/**
 * Make an API call to the LLM provider
 * @param {string} systemPrompt - System message
 * @param {string} userPrompt - User message
 * @param {number} maxTokens - Max response tokens
 * @returns {Promise<string>} Raw response text
 */
async function callLLM(systemPrompt, userPrompt, maxTokens = 1000) {
    // Check if AI is enabled
    if (!await isAiEnabled()) {
        throw new Error('AI is disabled. Enable it in Settings.');
    }

    // Check rate limits
    const rateCheck = checkRateLimit();
    if (!rateCheck.allowed) {
        throw new Error(`Rate limited. Please wait ${formatWaitTime(rateCheck.waitMs)}.`);
    }

    // Get API key
    const apiKey = await loadApiKey();
    if (!apiKey) {
        throw new Error('No API key configured. Add one in Settings > AI.');
    }

    // Get provider
    const provider = await getProvider();
    const endpoint = ENDPOINTS[provider] || ENDPOINTS.groq;
    const model = MODELS[provider] || MODELS.groq;

    const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify({
            model: model,
            messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userPrompt }
            ],
            max_tokens: maxTokens,
            temperature: 0.4
        })
    });

    // Record the request for rate limiting
    recordRequest();

    if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        const errMsg = errorData.error?.message || '';
        console.error(`[FormSage AI] API ${response.status}: ${errMsg}`);

        if (response.status === 429) {
            throw new Error('API rate limit exceeded. Please wait a moment.');
        }
        if (response.status === 401) {
            throw new Error('Invalid API key. Check your key in Settings > AI.');
        }
        if (response.status === 413 || errMsg.toLowerCase().includes('too large')) {
            throw new Error('Request too large. Try analyzing a simpler form.');
        }
        if (response.status === 400 && errMsg.toLowerCase().includes('model')) {
            throw new Error(`Model error: ${errMsg.substring(0, 80)}`);
        }
        throw new Error(errMsg || `API error: ${response.status}`);
    }

    const data = await response.json();
    const content = data.choices?.[0]?.message?.content?.trim();

    if (!content) {
        throw new Error('No response from AI');
    }

    return content;
}

/**
 * Generate AI suggestions for ALL fields in a SINGLE API call
 * This is the primary method - avoids rate limits by batching everything
 * 
 * @param {Array} fields - Array of field objects to get suggestions for
 * @param {Object} profile - User profile data
 * @returns {Promise<{success: boolean, results?: Array, error?: string}>}
 */
export async function generateBatchSuggestions(fields, profile) {
    try {
        if (!fields || fields.length === 0) {
            return { success: false, error: 'No fields to process' };
        }

        // Cap to max 15 fields per batch
        const MAX_BATCH = 15;
        const fieldsToProcess = fields.slice(0, MAX_BATCH);
        const overflow = fields.slice(MAX_BATCH);

        // ============================================================
        // KEYWORD-CONTEXT PIPELINE
        // For each field:
        //   1. Parse the question text
        //   2. Extract keywords
        //   3. Find matching profile sections for those keywords
        //   4. Build targeted context per field
        // This gives the AI focused, relevant context per question
        // ============================================================
        const profileSections = buildProfileSections(profile);

        const fieldsList = fieldsToProcess.map((field, index) => {
            const question = field.label || field.name || 'Unknown';
            const htmlType = field.htmlType || field.fieldType || field.inputType || 'text';

            // Step 1: Parse question and extract keywords
            const keywords = extractKeywords(question);

            // Step 2: Find relevant profile context for this specific question
            const relevantContext = findRelevantContext(keywords, question, profileSections);

            // Step 3: Build the field description with targeted context
            let desc = `${index + 1}. QUESTION: "${question}"`;

            // Add format hints -- check question semantics FIRST, then fall back to HTML type
            const lowerQ = question.toLowerCase();
            const isYesNoQuestion = /^(are you|can you|do you|will you|would you|have you|is it|could you|did you)\b/i.test(question)
                || /\b(able to|willing to|available to|eligible|authorized|legally)\b/i.test(question);
            const isDateQuestion = htmlType === 'date' || /\b(date|when|earliest|start date|completion date|graduation date)\b/i.test(lowerQ);
            const isShortAnswer = /\b(how many|how much|what is your|salary|gpa|years of|number of)\b/i.test(lowerQ);

            if (isDateQuestion) {
                desc += `\n   FORMAT: Respond with ONLY a date (e.g., "2026-06-01" or "June 2026"). No sentences.`;
            } else if (isYesNoQuestion) {
                desc += `\n   FORMAT: 1 sentence MAX. Answer directly: "Yes, ..." or "No, ..." — do NOT write a paragraph.`;
            } else if (isShortAnswer) {
                desc += `\n   FORMAT: Short factual answer (a number, a value, or 1 sentence). No paragraphs.`;
            } else if (htmlType === 'checkbox-group' || htmlType === 'radio') {
                const optList = (field.options || []).slice(0, 10).map(o => o.text || o.value).join(', ');
                if (optList) desc += `\n   FORMAT: Choose EXACTLY ONE: [${optList}]`;
            } else if (htmlType === 'select' || htmlType === 'combobox') {
                const optList = (field.options || []).slice(0, 10).map(o => o.text || o.value).join(', ');
                if (optList) desc += `\n   FORMAT: Choose EXACTLY ONE: [${optList}]`;
            } else if (htmlType === 'checkbox') {
                desc += `\n   FORMAT: Answer "Yes" or "No" only.`;
            } else if (htmlType === 'textarea') {
                desc += `\n   FORMAT: 3-5 specific sentences. Reference the RELEVANT CONTEXT below.`;
            }

            // Attach targeted context
            if (relevantContext) {
                desc += `\n   RELEVANT CONTEXT FROM PROFILE:\n   ${relevantContext}`;
            }

            return desc;
        }).join('\n\n');

        const systemPrompt = `You are an expert job application assistant. Each question below includes RELEVANT CONTEXT from the user's profile -- use it to write accurate, specific answers.

RULES:
1. READ each question carefully. Your answer must DIRECTLY address what is asked.
2. USE the RELEVANT CONTEXT provided under each question. Do NOT ignore it.
3. DATE fields: respond with ONLY a date. Never a sentence.
4. Yes/No or choice fields: respond with ONLY the option text.
5. Open-ended questions: write 3-5 sentences using the context provided. Be specific -- mention real projects, tools, skills.
6. "Can you work full-time/in-person?" type questions: answer directly (e.g., "Yes, I am available to work full-time in [location] for the duration of the internship.")
7. NEVER write generic filler. Every answer must be unique and specific.

Respond with ONLY valid JSON. No markdown, no explanation.`;

        const userPrompt = `FORM FIELDS (each has relevant context from the user's profile):

${fieldsList}

Respond with JSON: {"1": "answer1", "2": "answer2", ...}
Each answer MUST use the RELEVANT CONTEXT provided for its question.`;

        // Scale tokens: ~300 per field for detailed answers, minimum 800, max 4096
        const maxTokens = Math.max(800, Math.min(fieldsToProcess.length * 300, 4096));

        // Single API call for all fields
        const rawResponse = await callLLM(systemPrompt, userPrompt, maxTokens);

        // Parse the JSON response
        const suggestions = parseJsonResponse(rawResponse);

        if (!suggestions) {
            throw new Error('Could not parse AI response');
        }

        // Map suggestions back to fields
        const results = fieldsToProcess.map((field, index) => {
            const key = String(index + 1);
            const suggestion = suggestions[key];

            if (suggestion && String(suggestion).trim()) {
                return {
                    ...field,
                    aiSuggestion: String(suggestion).trim(),
                    aiSource: 'ai'
                };
            } else {
                return {
                    ...field,
                    aiSuggestion: null,
                    aiError: 'No suggestion in response'
                };
            }
        });

        // Any overflow fields get null (they weren't sent to AI)
        for (const field of overflow) {
            results.push({
                ...field,
                aiSuggestion: null,
                aiError: 'Batch limit reached'
            });
        }

        return { success: true, results };

    } catch (error) {
        console.error('[FormSage AI] Batch error:', error);
        return { success: false, error: error.message };
    }
}

/**
 * Parse JSON from LLM response, handling common formatting issues
 * LLMs sometimes wrap JSON in markdown code fences or add extra text
 * @param {string} raw - Raw LLM response
 * @returns {Object|null} Parsed object or null
 */
function parseJsonResponse(raw) {
    if (!raw) return null;

    // Try direct parse first
    try {
        return JSON.parse(raw);
    } catch (e) {
        // Continue to cleanup attempts
    }

    // Try extracting JSON from markdown code fences
    const fenceMatch = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (fenceMatch) {
        try {
            return JSON.parse(fenceMatch[1].trim());
        } catch (e) {
            // Continue
        }
    }

    // Try finding the first { ... } block
    const braceMatch = raw.match(/\{[\s\S]*\}/);
    if (braceMatch) {
        try {
            return JSON.parse(braceMatch[0]);
        } catch (e) {
            // Continue
        }
    }

    return null;
}

// ============================================================
// KEYWORD-CONTEXT PIPELINE
// Parses questions, extracts keywords, and finds relevant
// profile sections to give the AI targeted context per field
// ============================================================

// Stop words that don't carry meaning for matching
const STOP_WORDS = new Set([
    'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
    'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could',
    'should', 'may', 'might', 'shall', 'can', 'need', 'must',
    'i', 'me', 'my', 'we', 'our', 'you', 'your', 'he', 'she', 'it',
    'they', 'them', 'this', 'that', 'these', 'those', 'what', 'which',
    'who', 'whom', 'how', 'when', 'where', 'why',
    'and', 'or', 'but', 'if', 'then', 'else', 'for', 'of', 'in', 'on',
    'at', 'to', 'from', 'by', 'with', 'about', 'into', 'through',
    'not', 'no', 'nor', 'so', 'too', 'very', 'just', 'also',
    'any', 'all', 'each', 'every', 'both', 'few', 'more', 'most',
    'other', 'some', 'such', 'than', 'up', 'out',
    'please', 'provide', 'describe', 'explain', 'tell', 'briefly',
    'include', 'sure', 'able', 'yes', 'no', 'type', 'response',
    'field', 'question', 'answer', 'following', 'below'
]);

// Topic keyword clusters for matching questions to profile sections
const TOPIC_CLUSTERS = {
    work: ['work', 'job', 'career', 'employment', 'position', 'role', 'company', 'intern', 'internship', 'full-time', 'part-time', 'experience', 'professional'],
    education: ['education', 'university', 'college', 'school', 'degree', 'major', 'minor', 'gpa', 'phd', 'masters', 'bachelor', 'academic', 'program', 'department', 'graduation', 'graduate', 'undergraduate', 'coursework', 'study'],
    skills: ['skill', 'technical', 'proficiency', 'language', 'framework', 'tool', 'technology', 'programming', 'software', 'certification'],
    research: ['research', 'paper', 'publication', 'project', 'thesis', 'dissertation', 'lab', 'experiment', 'methodology', 'finding', 'analysis'],
    personal: ['name', 'first', 'last', 'personal', 'pronoun', 'about', 'summary', 'introduce', 'yourself'],
    contact: ['email', 'phone', 'linkedin', 'github', 'portfolio', 'website', 'contact', 'address', 'url'],
    location: ['location', 'city', 'state', 'country', 'address', 'zip', 'relocate', 'remote', 'person', 'onsite', 'in-person'],
    authorization: ['authorized', 'authorization', 'sponsor', 'sponsorship', 'visa', 'h1b', 'h-1b', 'citizenship', 'eligible', 'legal', 'right'],
    availability: ['start', 'date', 'available', 'availability', 'earliest', 'begin', 'when', 'timeline', 'notice'],
    robotics: ['robot', 'robotics', 'embodied', 'physical', 'hardware', 'simulation', 'sim', 'manipulation', 'control', 'sensor', 'actuator'],
    ai_ml: ['ai', 'artificial', 'intelligence', 'machine', 'learning', 'deep', 'neural', 'model', 'llm', 'nlp', 'computer', 'vision', 'reinforcement', 'training', 'fine-tune', 'lora']
};

/**
 * Extract meaningful keywords from a question string
 * @param {string} question - The question/label text
 * @returns {string[]} Array of lowercase keywords
 */
function extractKeywords(question) {
    if (!question) return [];

    const words = question
        .toLowerCase()
        .replace(/[^a-z0-9\-\s]/g, ' ')
        .split(/\s+/)
        .filter(w => w.length > 1 && !STOP_WORDS.has(w));

    // Also extract multi-word phrases that carry meaning
    const lowerQ = question.toLowerCase();
    const phrases = [];
    const importantPhrases = [
        'start date', 'completion date', 'graduation date', 'phd completion',
        'work experience', 'research project', 'research paper',
        'full-time', 'part-time', 'in person', 'in-person',
        'physical robots', 'embodied ai', 'machine learning',
        'computer science', 'field of study', 'work authorization',
        'cover letter', 'why interested', 'problem addressed',
        'specific contributions', 'real robots', 'most relevant'
    ];
    for (const phrase of importantPhrases) {
        if (lowerQ.includes(phrase)) {
            phrases.push(phrase);
        }
    }

    return [...new Set([...words, ...phrases])];
}

/**
 * Build structured profile sections for keyword matching
 * Each section has a topic, keywords, and content
 * @param {Object} profile - User profile
 * @returns {Array<{topic: string, keywords: string[], content: string}>}
 */
function buildProfileSections(profile) {
    if (!profile) return [];

    const sections = [];

    // Personal info
    const firstName = profile.personal?.first_name || '';
    const lastName = profile.personal?.last_name || '';
    if (firstName || lastName) {
        sections.push({
            topic: 'personal',
            keywords: ['name', 'personal', 'first', 'last', firstName.toLowerCase(), lastName.toLowerCase()],
            content: `Name: ${firstName} ${lastName}`.trim()
        });
    }
    if (profile.personal?.pronouns) {
        sections.push({
            topic: 'personal',
            keywords: ['pronouns', 'gender'],
            content: `Pronouns: ${profile.personal.pronouns}`
        });
    }

    // Contact
    const contactItems = [];
    if (profile.contact?.email) contactItems.push(`Email: ${profile.contact.email}`);
    if (profile.contact?.phone) contactItems.push(`Phone: ${profile.contact.phone}`);
    if (profile.contact?.linkedin) contactItems.push(`LinkedIn: ${profile.contact.linkedin}`);
    if (profile.contact?.github) contactItems.push(`GitHub: ${profile.contact.github}`);
    if (profile.contact?.portfolio) contactItems.push(`Portfolio: ${profile.contact.portfolio}`);
    if (contactItems.length > 0) {
        sections.push({
            topic: 'contact',
            keywords: ['email', 'phone', 'linkedin', 'github', 'portfolio', 'contact', 'url', 'website'],
            content: contactItems.join(', ')
        });
    }

    // Address / Location
    const addrParts = [
        profile.address?.street, profile.address?.city,
        profile.address?.state, profile.address?.zip, profile.address?.country
    ].filter(Boolean);
    if (addrParts.length > 0) {
        sections.push({
            topic: 'location',
            keywords: ['address', 'city', 'state', 'country', 'location', 'zip', 'relocate', 'in-person', 'onsite',
                ...(profile.address?.city ? [profile.address.city.toLowerCase()] : []),
                ...(profile.address?.state ? [profile.address.state.toLowerCase()] : [])],
            content: `Location: ${addrParts.join(', ')}`
        });
    }

    // Work experience -- each job is a separate section for granular matching
    if (Array.isArray(profile.work_experience)) {
        for (const job of profile.work_experience.slice(0, 5)) {
            const title = job.title || '';
            const company = job.company || '';
            const dates = [job.start_date, job.end_date].filter(Boolean).join(' - ');
            const desc = job.description || '';

            const jobKeywords = ['work', 'experience', 'job', 'career', 'professional', 'role', 'position'];
            // Extract keywords from title and description
            if (title) jobKeywords.push(...title.toLowerCase().split(/\s+/).filter(w => w.length > 2));
            if (company) jobKeywords.push(company.toLowerCase());
            if (desc) {
                const descWords = desc.toLowerCase().split(/\s+/).filter(w => w.length > 3 && !STOP_WORDS.has(w));
                jobKeywords.push(...descWords.slice(0, 20));
            }

            sections.push({
                topic: 'work',
                keywords: [...new Set(jobKeywords)],
                content: `${title} at ${company}${dates ? ` (${dates})` : ''}: ${desc.substring(0, 300)}`
            });
        }
    }

    // Education -- each entry separately
    if (Array.isArray(profile.education)) {
        for (const edu of profile.education.slice(0, 3)) {
            const degree = edu.degree || '';
            const field = edu.field_of_study || '';
            const institution = edu.institution || '';
            const gradDate = edu.graduation_date || '';
            const gpa = edu.gpa || '';

            const eduKeywords = ['education', 'university', 'college', 'school', 'degree', 'academic',
                'graduation', 'graduate', 'program', 'department', 'study'];
            if (degree.toLowerCase().includes('phd') || degree.toLowerCase().includes('doctor')) {
                eduKeywords.push('phd', 'doctoral', 'completion', 'dissertation');
            }
            if (degree.toLowerCase().includes('master')) {
                eduKeywords.push('masters', 'graduate');
            }
            if (field) eduKeywords.push(...field.toLowerCase().split(/\s+/).filter(w => w.length > 2));
            if (institution) eduKeywords.push(institution.toLowerCase());

            let content = `${degree}${field ? ' in ' + field : ''}`;
            if (institution) content += ` from ${institution}`;
            if (gradDate) content += ` (Graduation: ${gradDate})`;
            if (gpa) content += ` GPA: ${gpa}`;

            sections.push({
                topic: 'education',
                keywords: [...new Set(eduKeywords)],
                content: content
            });
        }
    }

    // Skills
    const techSkills = profile.skills?.technical;
    if (Array.isArray(techSkills) && techSkills.length > 0) {
        sections.push({
            topic: 'skills',
            keywords: ['skill', 'technical', 'proficiency', 'tool', 'technology', 'programming', 'framework',
                ...techSkills.slice(0, 15).map(s => s.toLowerCase())],
            content: `Technical Skills: ${techSkills.join(', ')}`
        });
    }
    const languages = profile.skills?.languages;
    if (Array.isArray(languages) && languages.length > 0) {
        sections.push({
            topic: 'skills',
            keywords: ['language', 'speak', 'fluent', ...languages.map(l => l.toLowerCase())],
            content: `Languages: ${languages.join(', ')}`
        });
    }
    const certs = profile.skills?.certifications;
    if (Array.isArray(certs) && certs.length > 0) {
        sections.push({
            topic: 'skills',
            keywords: ['certification', 'certified', 'certificate', ...certs.map(c => c.toLowerCase().split(/\s+/)).flat()],
            content: `Certifications: ${certs.join(', ')}`
        });
    }

    // Work authorization
    if (profile.work_authorization) {
        const authParts = [];
        if (profile.work_authorization.authorized) authParts.push(`Authorized to work: ${profile.work_authorization.authorized}`);
        if (profile.work_authorization.sponsorship_needed) authParts.push(`Needs sponsorship: ${profile.work_authorization.sponsorship_needed}`);
        if (profile.work_authorization.earliest_start_date) authParts.push(`Earliest start date: ${profile.work_authorization.earliest_start_date}`);
        if (authParts.length > 0) {
            sections.push({
                topic: 'authorization',
                keywords: ['authorized', 'authorization', 'sponsor', 'sponsorship', 'visa', 'h1b', 'h-1b',
                    'work', 'eligible', 'legal', 'start', 'date', 'earliest', 'available', 'begin'],
                content: authParts.join('. ')
            });
        }
    }

    // Projects (if present in custom or similar)
    if (profile.projects && Array.isArray(profile.projects)) {
        for (const proj of profile.projects.slice(0, 5)) {
            const name = proj.name || proj.title || '';
            const desc = proj.description || '';
            const projKeywords = ['project', 'research', 'paper', 'publication'];
            if (name) projKeywords.push(...name.toLowerCase().split(/\s+/).filter(w => w.length > 2));
            if (desc) projKeywords.push(...desc.toLowerCase().split(/\s+/).filter(w => w.length > 3 && !STOP_WORDS.has(w)).slice(0, 20));

            sections.push({
                topic: 'research',
                keywords: [...new Set(projKeywords)],
                content: `Project: ${name} - ${desc.substring(0, 300)}`
            });
        }
    }

    // Custom fields
    if (profile.custom && typeof profile.custom === 'object') {
        for (const [key, value] of Object.entries(profile.custom)) {
            if (value) {
                sections.push({
                    topic: 'custom',
                    keywords: key.toLowerCase().split(/[_\-\s]+/).filter(w => w.length > 2),
                    content: `${key}: ${value}`
                });
            }
        }
    }

    return sections;
}

/**
 * Find relevant profile context for a question based on keywords
 * Returns a targeted context string for the AI
 * @param {string[]} keywords - Keywords extracted from the question
 * @param {string} question - The original question text
 * @param {Array} profileSections - Structured profile sections
 * @returns {string} Targeted context relevant to this question
 */
function findRelevantContext(keywords, question, profileSections) {
    if (!profileSections || profileSections.length === 0 || keywords.length === 0) {
        return '';
    }

    const lowerQ = (question || '').toLowerCase();

    // Score each profile section by relevance to this question
    const scored = profileSections.map(section => {
        let score = 0;

        // Direct keyword overlap
        for (const kw of keywords) {
            if (section.keywords.includes(kw)) {
                score += 3;
            }
            // Partial matches (keyword is substring of section keyword or vice versa)
            for (const sk of section.keywords) {
                if (sk.length > 3 && kw.length > 3 && (sk.includes(kw) || kw.includes(sk))) {
                    score += 1;
                }
            }
        }

        // Topic cluster matching: check if question keywords match a topic cluster
        for (const [topic, clusterWords] of Object.entries(TOPIC_CLUSTERS)) {
            const questionMatchesCluster = keywords.some(kw => clusterWords.includes(kw));
            if (questionMatchesCluster && section.topic === topic) {
                score += 5;
            }
        }

        // Bonus: if the question text directly mentions terms in the section content
        const contentWords = section.content.toLowerCase().split(/\s+/).filter(w => w.length > 3);
        for (const kw of keywords) {
            if (kw.length > 3 && contentWords.some(cw => cw.includes(kw))) {
                score += 1;
            }
        }

        return { section, score };
    });

    // Sort by score, take top relevant sections
    scored.sort((a, b) => b.score - a.score);

    // Take sections with score > 0, max 5 sections
    const relevant = scored.filter(s => s.score > 0).slice(0, 5);

    if (relevant.length === 0) {
        // If no specific match, provide a general summary (name + latest work + latest education)
        const general = profileSections
            .filter(s => ['personal', 'work', 'education'].includes(s.topic))
            .slice(0, 3);
        return general.map(s => s.content).join('\n   ');
    }

    return relevant.map(r => r.section.content).join('\n   ');
}

/**
 * Build profile context string for prompts (legacy, used by single-field mode)
 * @param {Object} profile - User profile
 * @returns {string}
 */
function buildProfileContext(profile) {
    if (!profile) return 'No profile data available.';

    const sections = [];

    // Personal
    const firstName = profile.personal?.first_name || '';
    const lastName = profile.personal?.last_name || '';
    if (firstName || lastName) {
        sections.push(`Name: ${firstName} ${lastName}`.trim());
    }
    if (profile.personal?.pronouns) {
        sections.push(`Pronouns: ${profile.personal.pronouns}`);
    }

    // Contact
    if (profile.contact?.email) sections.push(`Email: ${profile.contact.email}`);
    if (profile.contact?.phone) sections.push(`Phone: ${profile.contact.phone}`);
    if (profile.contact?.linkedin) sections.push(`LinkedIn: ${profile.contact.linkedin}`);
    if (profile.contact?.github) sections.push(`GitHub: ${profile.contact.github}`);
    if (profile.contact?.portfolio) sections.push(`Portfolio: ${profile.contact.portfolio}`);

    // Address
    const addrParts = [
        profile.address?.street,
        profile.address?.city,
        profile.address?.state,
        profile.address?.zip,
        profile.address?.country
    ].filter(Boolean);
    if (addrParts.length > 0) {
        sections.push(`Address: ${addrParts.join(', ')}`);
    }

    // Work experience (include descriptions for richer AI context)
    if (Array.isArray(profile.work_experience) && profile.work_experience.length > 0) {
        const jobs = profile.work_experience.slice(0, 3).map(job => {
            const parts = [job.title, job.company].filter(Boolean).join(' at ');
            const dates = [job.start_date, job.end_date].filter(Boolean).join(' - ');
            let line = parts + (dates ? ` (${dates})` : '');
            if (job.description) {
                line += `\n    Description: ${job.description.substring(0, 200)}`;
            }
            return line;
        }).filter(Boolean);
        if (jobs.length > 0) {
            sections.push(`Work Experience:\n  - ${jobs.join('\n  - ')}`);
        }
    }

    // Education (include graduation date, GPA, field of study)
    if (Array.isArray(profile.education) && profile.education.length > 0) {
        const edus = profile.education.slice(0, 3).map(edu => {
            const parts = [edu.degree, edu.field_of_study].filter(Boolean).join(' in ');
            let line = parts + (edu.institution ? ` from ${edu.institution}` : '');
            if (edu.graduation_date) line += ` (Graduation: ${edu.graduation_date})`;
            if (edu.gpa) line += ` GPA: ${edu.gpa}`;
            return line;
        }).filter(Boolean);
        if (edus.length > 0) {
            sections.push(`Education:\n  - ${edus.join('\n  - ')}`);
        }
    }

    // Skills
    const techSkills = profile.skills?.technical;
    if (Array.isArray(techSkills) && techSkills.length > 0) {
        sections.push(`Technical Skills: ${techSkills.slice(0, 15).join(', ')}`);
    }
    const languages = profile.skills?.languages;
    if (Array.isArray(languages) && languages.length > 0) {
        sections.push(`Languages: ${languages.join(', ')}`);
    }
    const certs = profile.skills?.certifications;
    if (Array.isArray(certs) && certs.length > 0) {
        sections.push(`Certifications: ${certs.join(', ')}`);
    }

    // Work authorization
    if (profile.work_authorization) {
        const authParts = [];
        if (profile.work_authorization.authorized) authParts.push(`Authorized to work: ${profile.work_authorization.authorized}`);
        if (profile.work_authorization.sponsorship_needed) authParts.push(`Needs sponsorship: ${profile.work_authorization.sponsorship_needed}`);
        if (profile.work_authorization.earliest_start_date) authParts.push(`Earliest start: ${profile.work_authorization.earliest_start_date}`);
        if (authParts.length > 0) sections.push(authParts.join(', '));
    }

    // Custom fields
    if (profile.custom && typeof profile.custom === 'object') {
        for (const [key, value] of Object.entries(profile.custom)) {
            if (value) sections.push(`${key}: ${value}`);
        }
    }

    return sections.length > 0 ? sections.join('\n') : 'No profile data available.';
}

/**
 * Generate AI suggestion for a SINGLE field (fallback/legacy)
 * @param {Object} field - Field information
 * @param {Object} profile - User profile data
 * @returns {Promise<{success: boolean, suggestion?: string, error?: string}>}
 */
export async function generateSuggestion(field, profile) {
    try {
        const profileContext = buildProfileContext(profile);

        const systemPrompt = 'You are a helpful assistant that provides concise, professional responses for form fields. Respond with only the suggested content, no explanations or formatting.';

        let userPrompt;
        const label = (field.label || '').toLowerCase();

        if (field.fieldType === 'textarea' || label.includes('cover') || label.includes('why') || label.includes('interest')) {
            userPrompt = `Fill this form field with a professional response.

Field: "${field.label || 'Unknown'}" (${field.fieldType || 'text'})
Placeholder: ${field.placeholder || 'None'}

User Profile:
${profileContext}

Write 2-3 sentences maximum. Be professional and concise. Respond with only the answer.`;
        } else {
            userPrompt = `Suggest a value for this form field.

Field: "${field.label || 'Unknown'}" (${field.fieldType || 'text'})
Placeholder: ${field.placeholder || 'None'}

User Profile:
${profileContext}

Respond with only the suggested value, nothing else.`;
        }

        const response = await callLLM(systemPrompt, userPrompt, 500);
        return { success: true, suggestion: response };

    } catch (error) {
        console.error('[FormSage AI] Error:', error);
        return { success: false, error: error.message };
    }
}

/**
 * Fallback to rule-based suggestions when AI fails or is disabled
 * @param {Object} field - Field information
 * @param {Object} profile - User profile
 * @returns {string|null}
 */
export function fallbackSuggestion(field, profile) {
    if (!profile) return null;

    const label = (field.label || '').toLowerCase();

    if (label.includes('name') && label.includes('full')) {
        const first = profile.personal?.first_name || '';
        const last = profile.personal?.last_name || '';
        return first || last ? `${first} ${last}`.trim() : null;
    }

    if (label.includes('email')) return profile.contact?.email || null;
    if (label.includes('phone')) return profile.contact?.phone || null;
    if (label.includes('linkedin')) return profile.contact?.linkedin || null;
    if (label.includes('github')) return profile.contact?.github || null;

    if (label.includes('location') || label.includes('city')) {
        const parts = [profile.address?.city, profile.address?.state].filter(Boolean);
        return parts.length > 0 ? parts.join(', ') : null;
    }

    if (label.includes('summary') || label.includes('about')) {
        const name = `${profile.personal?.first_name || ''} ${profile.personal?.last_name || ''}`.trim();
        const title = profile.work_experience?.[0]?.title;
        const company = profile.work_experience?.[0]?.company;
        if (name && title) {
            return `${name} is a ${title}${company ? ` at ${company}` : ''}.`;
        }
    }

    // Work authorization questions
    if (label.includes('authorized') && label.includes('work')) {
        return profile.work_authorization?.authorized || 'Yes';
    }
    if (label.includes('sponsor') || label.includes('visa') || label.includes('h-1b') || label.includes('h1b')) {
        return profile.work_authorization?.sponsorship_needed || 'No';
    }

    // Start date
    if (label.includes('start date') || label.includes('earliest') && label.includes('date')) {
        return profile.work_authorization?.earliest_start_date || null;
    }

    // State/country for already-matched types
    if (label.includes('state') || label.includes('province')) {
        return profile.address?.state || null;
    }
    if (label.includes('country')) {
        return profile.address?.country || null;
    }

    // "How did you hear about us?" / referral source: prefer an option that will match dropdowns
    if (label.includes('hear about') || label.includes('how did you hear') || label.includes('referral source')) {
        const opts = field.options || [];
        const prefer = ['Job Board', 'University/College', 'Referral', 'Social Media', 'Recruiter Outreach'];
        for (const p of prefer) {
            if (opts.some(o => (o.text || o.value || '').toLowerCase().includes(p.toLowerCase()))) return p;
        }
        if (opts.length > 0) return (opts[0].text || opts[0].value) || null;
    }

    return null;
}
