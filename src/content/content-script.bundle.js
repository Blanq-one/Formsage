(() => {
  // src/agents/capabilities.js
  var CapabilityTiers = {
    OBSERVE: 0,
    SUGGEST: 1,
    EXECUTE: 2,
    SUBMIT: 3
    // Always disallowed
  };
  var ActionCapabilities = {
    // Tier 0 - Autonomous observation
    "scan_dom": CapabilityTiers.OBSERVE,
    "identify_fields": CapabilityTiers.OBSERVE,
    "extract_labels": CapabilityTiers.OBSERVE,
    "detect_sections": CapabilityTiers.OBSERVE,
    "compute_confidence": CapabilityTiers.OBSERVE,
    // Tier 1 - Autonomous suggestions
    "match_profile": CapabilityTiers.SUGGEST,
    "rank_suggestions": CapabilityTiers.SUGGEST,
    "flag_ambiguity": CapabilityTiers.SUGGEST,
    "recommend_ai": CapabilityTiers.SUGGEST,
    // Tier 2 - User-gated only
    "fill_field": CapabilityTiers.EXECUTE,
    "highlight_field": CapabilityTiers.EXECUTE,
    "clear_field": CapabilityTiers.EXECUTE,
    "revert_field": CapabilityTiers.EXECUTE,
    // Tier 3 - NEVER allowed
    "submit_form": CapabilityTiers.SUBMIT,
    "click_button": CapabilityTiers.SUBMIT,
    "navigate_page": CapabilityTiers.SUBMIT
  };
  var currentContext = {
    userTriggered: false,
    maxAllowedTier: CapabilityTiers.SUGGEST
  };
  function setExecutionContext(context) {
    currentContext = {
      userTriggered: !!context.userTriggered,
      maxAllowedTier: context.userTriggered ? CapabilityTiers.EXECUTE : CapabilityTiers.SUGGEST
    };
  }
  function resetToAutonomous() {
    currentContext = {
      userTriggered: false,
      maxAllowedTier: CapabilityTiers.SUGGEST
    };
  }
  function checkActionAllowed(action) {
    const requiredTier = ActionCapabilities[action];
    if (requiredTier === void 0) {
      return { allowed: false, reason: `Unknown action: ${action}` };
    }
    if (requiredTier === CapabilityTiers.SUBMIT) {
      return {
        allowed: false,
        reason: "Form submission and navigation are explicitly disallowed for security"
      };
    }
    if (requiredTier > currentContext.maxAllowedTier) {
      if (!currentContext.userTriggered) {
        return {
          allowed: false,
          reason: `Action '${action}' requires explicit user confirmation`
        };
      }
      return {
        allowed: false,
        reason: `Action '${action}' exceeds current privilege level`
      };
    }
    return { allowed: true };
  }
  async function executeWithGuard(action, executor) {
    const check = checkActionAllowed(action);
    if (!check.allowed) {
      console.warn(`[FormSage] Action blocked: ${action} - ${check.reason}`);
      throw new Error(check.reason);
    }
    console.log(`[FormSage] Executing action: ${action} (Tier ${ActionCapabilities[action]})`);
    return await executor();
  }

  // src/agents/analyzer.js
  var FieldTypes = {
    TEXT: "text",
    EMAIL: "email",
    PHONE: "phone",
    NAME: "name",
    ADDRESS: "address",
    DATE: "date",
    NUMBER: "number",
    URL: "url",
    SELECT: "select",
    TEXTAREA: "textarea",
    CHECKBOX: "checkbox",
    RADIO: "radio",
    PASSWORD: "password",
    FILE: "file",
    UNKNOWN: "unknown"
  };
  var SensitiveCategories = {
    SSN: "ssn",
    EEO: "eeo",
    FINANCIAL: "financial",
    HEALTH: "health",
    PASSWORD: "password"
  };
  var FieldPatterns = {
    email: /email|e-mail/i,
    phone: /phone|tel|mobile|cell/i,
    firstName: /first.?name|fname|given.?name/i,
    lastName: /last.?name|lname|surname|family.?name/i,
    fullName: /full.?name|^name$/i,
    address: /address|street|address\s*line\s*1|address\s*line\s*2/i,
    city: /city|town/i,
    state: /state|province|region/i,
    zip: /zip|postal\s*code|postcode/i,
    county: /county/i,
    country: /country|nation/i,
    company: /company|employer|organization/i,
    title: /title|position|role|job/i,
    linkedin: /linkedin/i,
    github: /github/i,
    website: /website|portfolio|url/i,
    date: /date|dob|birthday|start.?date/i,
    ssn: /ssn|social.?security/i,
    gender: /gender|sex/i,
    ethnicity: /ethnic|race|origin/i,
    veteran: /veteran|military/i,
    disability: /disab/i,
    workAuth: /authorized?\s*(to)?\s*work|work\s*auth|legally\s*work|employment\s*eligib/i,
    sponsorship: /sponsor|visa|h.?1b|work\s*permit/i,
    startDate: /start\s*date|earliest.*date|available.*date|when.*start/i
  };
  var NON_QUESTION_LABELS = /* @__PURE__ */ new Set([
    "not disabled",
    "disabled",
    "enabled",
    "optional",
    "required",
    "leave blank",
    "n/a",
    "none",
    "select",
    "choose",
    "type here",
    "enter",
    "click",
    "search",
    "loading",
    "invalid",
    "error"
  ]);
  function isRealQuestionLabel(text) {
    if (!text || typeof text !== "string") return false;
    const t = text.trim().toLowerCase();
    if (t.length < 3) return false;
    if (NON_QUESTION_LABELS.has(t)) return false;
    if (/^(optional|required|not disabled|enabled|disabled)\s*[*]?$/i.test(t)) return false;
    return true;
  }
  function extractLabel(field) {
    if (field.id) {
      try {
        const label = document.querySelector(`label[for="${CSS.escape(field.id)}"]`);
        if (label) {
          const text = label.textContent.trim();
          if (isRealQuestionLabel(text)) return text;
        }
      } catch (e) {
      }
    }
    const parentLabel = field.closest("label");
    if (parentLabel) {
      const clone = parentLabel.cloneNode(true);
      const inputs = clone.querySelectorAll("input, select, textarea");
      inputs.forEach((el) => el.remove());
      const text = clone.textContent.trim();
      if (isRealQuestionLabel(text)) return text;
    }
    const ariaLabel = field.getAttribute("aria-label");
    if (ariaLabel && isRealQuestionLabel(ariaLabel)) {
      return ariaLabel;
    }
    const labelledBy = field.getAttribute("aria-labelledby");
    if (labelledBy) {
      try {
        const labelEl = document.getElementById(labelledBy);
        if (labelEl) {
          const text = labelEl.textContent.trim();
          if (isRealQuestionLabel(text)) return text;
        }
      } catch (e) {
      }
    }
    let prevEl = field.previousElementSibling;
    let attempts = 0;
    while (prevEl && attempts < 5) {
      if (["LABEL", "SPAN", "P", "DIV", "H2", "H3", "H4", "H5", "LEGEND"].includes(prevEl.tagName)) {
        const text = prevEl.textContent.trim().replace(/\s*\*\s*$/, "").trim();
        if (text.length > 3 && text.length < 500 && isRealQuestionLabel(text)) return text;
      }
      prevEl = prevEl.previousElementSibling;
      attempts++;
    }
    let parent = field.parentElement;
    for (let depth = 0; depth < 4 && parent; depth++) {
      let prevSib = parent.previousElementSibling;
      let sibAttempts = 0;
      while (prevSib && sibAttempts < 3) {
        const text = prevSib.textContent.trim().replace(/\s*\*\s*$/, "").trim();
        if (text.length > 5 && text.length < 500 && !prevSib.querySelector("input, select, textarea") && isRealQuestionLabel(text)) {
          return text;
        }
        prevSib = prevSib.previousElementSibling;
        sibAttempts++;
      }
      const wrapper = parent;
      const labelInWrapper = wrapper.querySelector('label, legend, h3, h4, h5, [class*="label"], [class*="question"]');
      if (labelInWrapper && !labelInWrapper.contains(field)) {
        const text = labelInWrapper.textContent.trim().replace(/\s*\*\s*$/, "").trim();
        if (text.length > 3 && text.length < 500 && isRealQuestionLabel(text)) return text;
      }
      parent = parent.parentElement;
    }
    if (field.placeholder && isRealQuestionLabel(field.placeholder)) {
      return field.placeholder;
    }
    if (field.name && !/^[0-9a-f\-]{8,}$/i.test(field.name)) {
      return field.name.replace(/[_\-\[\]]/g, " ").replace(/([A-Z])/g, " $1").trim();
    }
    return "";
  }
  function extractInputComboboxOptions(field) {
    const options = [];
    const listId = field.getAttribute("list");
    if (listId) {
      try {
        const datalist = document.getElementById(listId);
        if (datalist && datalist.tagName === "DATALIST") {
          datalist.querySelectorAll("option").forEach((opt) => {
            const v = (opt.value || opt.textContent || "").trim();
            if (v) options.push({ value: v, text: v });
          });
        }
      } catch (e) {
      }
    }
    const controlsId = field.getAttribute("aria-controls") || field.getAttribute("aria-owns");
    if (options.length === 0 && controlsId) {
      try {
        const listbox = document.getElementById(controlsId);
        if (listbox) {
          listbox.querySelectorAll('[role="option"], li, [data-value]').forEach((el) => {
            const text = (el.textContent || el.getAttribute("data-value") || "").trim();
            if (text && text.length < 100) options.push({ value: text, text });
          });
        }
      } catch (e) {
      }
    }
    return options;
  }
  function extractSelectOptions(field) {
    if (field.tagName !== "SELECT") return [];
    return Array.from(field.options).filter((opt) => opt.value !== "" && opt.value !== "null").map((opt) => ({
      value: opt.value,
      text: opt.text.trim()
    }));
  }
  function extractRadioOptions(field) {
    if (field.type !== "radio" || !field.name) return [];
    const radios = document.querySelectorAll(`input[type="radio"][name="${CSS.escape(field.name)}"]`);
    return Array.from(radios).map((radio) => {
      let text = "";
      if (radio.id) {
        try {
          const label = document.querySelector(`label[for="${CSS.escape(radio.id)}"]`);
          if (label) text = label.textContent.trim();
        } catch (e) {
        }
      }
      if (!text) {
        const parentLabel = radio.closest("label");
        if (parentLabel) {
          const clone = parentLabel.cloneNode(true);
          clone.querySelectorAll("input").forEach((el) => el.remove());
          text = clone.textContent.trim();
        }
      }
      return {
        value: radio.value,
        text: text || radio.value
      };
    });
  }
  function determineFieldType(field, label) {
    const inputType = field.type?.toLowerCase() || "";
    const combinedText = `${label} ${field.name || ""} ${field.id || ""} ${field.className || ""}`.toLowerCase();
    if (inputType === "email") return FieldTypes.EMAIL;
    if (inputType === "tel") return FieldTypes.PHONE;
    if (inputType === "date" || inputType === "datetime-local" || inputType === "month") return FieldTypes.DATE;
    if (inputType === "number") return FieldTypes.NUMBER;
    if (inputType === "url") return FieldTypes.URL;
    if (inputType === "password") return FieldTypes.PASSWORD;
    if (inputType === "file") return FieldTypes.FILE;
    if (FieldPatterns.email.test(combinedText)) return FieldTypes.EMAIL;
    if (FieldPatterns.phone.test(combinedText)) return FieldTypes.PHONE;
    if (FieldPatterns.ssn.test(combinedText)) return "ssn";
    if (FieldPatterns.gender.test(combinedText)) return "gender";
    if (FieldPatterns.ethnicity.test(combinedText)) return "ethnicity";
    if (FieldPatterns.veteran.test(combinedText)) return "veteran";
    if (FieldPatterns.disability.test(combinedText)) return "disability";
    if (FieldPatterns.firstName.test(combinedText)) return "firstName";
    if (FieldPatterns.lastName.test(combinedText)) return "lastName";
    if (FieldPatterns.fullName.test(combinedText)) return "fullName";
    if (FieldPatterns.address.test(combinedText)) return "address";
    if (FieldPatterns.city.test(combinedText)) return "city";
    if (FieldPatterns.state.test(combinedText)) return "state";
    if (FieldPatterns.zip.test(combinedText)) return "zip";
    if (FieldPatterns.country.test(combinedText)) return "country";
    if (FieldPatterns.county.test(combinedText)) return "county";
    if (FieldPatterns.company.test(combinedText)) return "company";
    if (FieldPatterns.title.test(combinedText)) return "jobTitle";
    if (FieldPatterns.linkedin.test(combinedText)) return "linkedin";
    if (FieldPatterns.github.test(combinedText)) return "github";
    if (FieldPatterns.website.test(combinedText)) return "website";
    if (FieldPatterns.workAuth.test(combinedText)) return "workAuth";
    if (FieldPatterns.sponsorship.test(combinedText)) return "sponsorship";
    if (FieldPatterns.startDate.test(combinedText)) return "startDate";
    if (FieldPatterns.date.test(combinedText)) return FieldTypes.DATE;
    if (inputType === "checkbox") return FieldTypes.CHECKBOX;
    if (inputType === "radio") return FieldTypes.RADIO;
    if (field.tagName === "SELECT") return FieldTypes.SELECT;
    if (field.tagName === "TEXTAREA") return FieldTypes.TEXTAREA;
    return FieldTypes.TEXT;
  }
  function checkSensitive(label, fieldType) {
    const text = label.toLowerCase();
    if (FieldPatterns.ssn.test(text)) {
      return { sensitive: true, category: SensitiveCategories.SSN };
    }
    if (FieldPatterns.gender.test(text) || FieldPatterns.ethnicity.test(text) || FieldPatterns.veteran.test(text) || FieldPatterns.disability.test(text)) {
      return { sensitive: true, category: SensitiveCategories.EEO };
    }
    if (fieldType === FieldTypes.PASSWORD) {
      return { sensitive: true, category: SensitiveCategories.PASSWORD };
    }
    return { sensitive: false };
  }
  function isShortChoiceLabel(label) {
    if (!label) return false;
    const normalized = label.toLowerCase().trim();
    return /^(yes|no|n\/a|not\s*applicable|true|false|maybe|other|none|prefer\s*not|decline)$/i.test(normalized);
  }
  function extractQuestionLabel(field) {
    const MAX_LEN = 800;
    const MIN_LEN = 10;
    const wrapper = field.closest('.question, .field, .form-group, .field-wrapper, fieldset, [class*="question"], [class*="field"], [data-automation-id]');
    if (wrapper) {
      const candidates = wrapper.querySelectorAll("legend, p, label, span, div, h3, h4, h5");
      let best = "";
      for (const el of candidates) {
        if (el.contains(field)) continue;
        const text = el.textContent.trim().replace(/\s*\*\s*$/, "").trim();
        if (text.length < MIN_LEN || text.length > MAX_LEN || isShortChoiceLabel(text)) continue;
        if (text.includes("?") && text.length > best.length) best = text;
      }
      if (best) return best;
      for (const el of candidates) {
        if (el.contains(field)) continue;
        const text = el.textContent.trim().replace(/\s*\*\s*$/, "").trim();
        if (text.length >= MIN_LEN && text.length <= MAX_LEN && !isShortChoiceLabel(text) && text.length > best.length) {
          best = text;
        }
      }
      if (best) return best;
    }
    let current = field.closest("label") || field;
    let prev = current.previousElementSibling;
    let attempts = 0;
    while (prev && attempts < 5) {
      const text = prev.textContent.trim().replace(/\s*\*\s*$/, "").trim();
      if (text.length >= MIN_LEN && text.length <= MAX_LEN && !isShortChoiceLabel(text)) return text;
      prev = prev.previousElementSibling;
      attempts++;
    }
    let parent = field.parentElement;
    for (let i = 0; i < 3 && parent; i++) {
      const prevSib = parent.previousElementSibling;
      if (prevSib) {
        const text = prevSib.textContent.trim().replace(/\s*\*\s*$/, "").trim();
        if (text.length >= MIN_LEN && text.length <= MAX_LEN && !isShortChoiceLabel(text)) return text;
      }
      parent = parent.parentElement;
    }
    return "";
  }
  function extractCheckboxGroupOptions(checkboxes) {
    return Array.from(checkboxes).map((cb) => {
      let text = "";
      if (cb.id) {
        try {
          const label = document.querySelector(`label[for="${CSS.escape(cb.id)}"]`);
          if (label) text = label.textContent.trim();
        } catch (e) {
        }
      }
      if (!text) {
        const parentLabel = cb.closest("label");
        if (parentLabel) {
          const clone = parentLabel.cloneNode(true);
          clone.querySelectorAll("input").forEach((el) => el.remove());
          text = clone.textContent.trim();
        }
      }
      return {
        value: cb.value || text || "true",
        text: text || cb.value || "Yes"
      };
    });
  }
  function findNearbyCheckboxGroup(field) {
    let el = field.parentElement;
    while (el && el !== document.body) {
      const checkboxes = el.querySelectorAll('input[type="checkbox"]');
      if (checkboxes.length >= 2 && checkboxes.length <= 3) {
        const allShort = Array.from(checkboxes).every((cb) => {
          const lbl = extractLabel(cb);
          return isShortChoiceLabel(lbl);
        });
        if (allShort) return Array.from(checkboxes);
      }
      el = el.parentElement;
    }
    return [field];
  }
  function isElementVisible(el) {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;
    if (typeof el.checkVisibility === "function") {
      try {
        return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
      } catch (e) {
      }
    }
    const style = window.getComputedStyle(el);
    if (style.display === "none") return false;
    if (style.visibility === "hidden" || style.visibility === "collapse") return false;
    if (parseFloat(style.opacity) === 0) return false;
    if (el.hasAttribute("hidden")) return false;
    if (el.getAttribute("aria-hidden") === "true") return false;
    let parent = el.parentElement;
    while (parent && parent !== document.body) {
      const pStyle = window.getComputedStyle(parent);
      if (pStyle.display === "none") return false;
      if (pStyle.visibility === "hidden") return false;
      if (parseFloat(pStyle.opacity) === 0) return false;
      if (parent.hasAttribute("hidden")) return false;
      if (parent.getAttribute("aria-hidden") === "true") return false;
      parent = parent.parentElement;
    }
    if (rect.right < 0 || rect.bottom < 0) return false;
    if (rect.left > window.innerWidth + 100 || rect.top > window.innerHeight + 2e3) return false;
    return true;
  }
  function computeConfidence(fieldInfo) {
    let score = 0.5;
    if (["email", "tel", "date", "url", "number"].includes(fieldInfo.inputType)) {
      score += 0.3;
    }
    if (fieldInfo.label && fieldInfo.label.length > 2) {
      score += 0.2;
    }
    if (fieldInfo.hasAriaLabel) {
      score += 0.1;
    }
    if (fieldInfo.options && fieldInfo.options.length > 0 && fieldInfo.options.length <= 20) {
      score += 0.1;
    }
    if (fieldInfo.fieldType === FieldTypes.UNKNOWN) {
      score -= 0.3;
    }
    return Math.max(0, Math.min(1, score));
  }
  async function analyzePageFields() {
    return executeWithGuard("scan_dom", async () => {
      const fields = document.querySelectorAll("input, select, textarea");
      const results = [];
      const processedRadioGroups = /* @__PURE__ */ new Set();
      const processedCheckboxGroups = /* @__PURE__ */ new Set();
      const processedCheckboxIds = /* @__PURE__ */ new Set();
      for (const field of fields) {
        if (field.type === "hidden" || field.type === "submit" || field.type === "button" || field.type === "password" || field.type === "file" || field.type === "reset" || field.type === "image") {
          continue;
        }
        if (!isElementVisible(field)) continue;
        if (field.type === "radio") {
          if (!field.name || processedRadioGroups.has(field.name)) continue;
          processedRadioGroups.add(field.name);
          const label2 = extractLabel(field);
          const fieldType2 = determineFieldType(field, label2);
          const sensitivity2 = checkSensitive(label2, fieldType2);
          const options = extractRadioOptions(field);
          const selected = document.querySelector(
            `input[type="radio"][name="${CSS.escape(field.name)}"]:checked`
          );
          const fieldInfo2 = {
            element: field,
            id: field.id || null,
            name: field.name,
            inputType: "radio",
            tagName: "input",
            label: label2,
            fieldType: fieldType2,
            htmlType: "radio",
            options,
            placeholder: null,
            required: field.required,
            hasAriaLabel: !!field.getAttribute("aria-label"),
            sensitive: sensitivity2.sensitive,
            sensitiveCategory: sensitivity2.category || null,
            currentValue: selected?.value || "",
            confidence: 0
          };
          fieldInfo2.confidence = computeConfidence(fieldInfo2);
          results.push(fieldInfo2);
          continue;
        }
        if (field.type === "checkbox") {
          if (field.name && processedCheckboxGroups.has(field.name)) continue;
          const directLabel = extractLabel(field);
          if (field.name) {
            const siblings = document.querySelectorAll(
              `input[type="checkbox"][name="${CSS.escape(field.name)}"]`
            );
            if (siblings.length > 1) {
              processedCheckboxGroups.add(field.name);
              const options = extractCheckboxGroupOptions(siblings);
              const questionLabel = extractQuestionLabel(field) || directLabel;
              if (!questionLabel) continue;
              const fieldType3 = determineFieldType(field, questionLabel);
              const sensitivity3 = checkSensitive(questionLabel, fieldType3);
              const checked = Array.from(siblings).find((cb) => cb.checked);
              const fieldInfo3 = {
                element: field,
                id: field.id || null,
                name: field.name,
                inputType: "checkbox-group",
                tagName: "input",
                label: questionLabel,
                fieldType: fieldType3,
                htmlType: "checkbox-group",
                options,
                placeholder: null,
                required: field.required,
                hasAriaLabel: !!field.getAttribute("aria-label"),
                sensitive: sensitivity3.sensitive,
                sensitiveCategory: sensitivity3.category || null,
                currentValue: checked?.value || "",
                confidence: 0
              };
              fieldInfo3.confidence = computeConfidence(fieldInfo3);
              results.push(fieldInfo3);
              continue;
            }
          }
          if (isShortChoiceLabel(directLabel)) {
            const group = findNearbyCheckboxGroup(field);
            if (group.length > 1) {
              group.forEach((cb) => {
                if (cb.name) processedCheckboxGroups.add(cb.name);
                processedCheckboxIds.add(cb.id || cb);
              });
              const options = extractCheckboxGroupOptions(group);
              const questionLabel = extractQuestionLabel(field);
              if (!questionLabel) continue;
              const fieldType3 = determineFieldType(field, questionLabel);
              const sensitivity3 = checkSensitive(questionLabel, fieldType3);
              const checked = group.find((cb) => cb.checked);
              const fieldInfo3 = {
                element: field,
                id: field.id || null,
                name: field.name || null,
                inputType: "checkbox-group",
                tagName: "input",
                label: questionLabel,
                fieldType: fieldType3,
                htmlType: "checkbox-group",
                options,
                placeholder: null,
                required: field.required,
                hasAriaLabel: !!field.getAttribute("aria-label"),
                sensitive: sensitivity3.sensitive,
                sensitiveCategory: sensitivity3.category || null,
                currentValue: checked?.value || "",
                confidence: 0
              };
              fieldInfo3.confidence = computeConfidence(fieldInfo3);
              results.push(fieldInfo3);
              continue;
            }
          }
          if (!directLabel) continue;
          if (isShortChoiceLabel(directLabel)) {
            if (processedCheckboxIds.has(field.id || field)) continue;
          }
          const fieldType2 = determineFieldType(field, directLabel);
          const sensitivity2 = checkSensitive(directLabel, fieldType2);
          const fieldInfo2 = {
            element: field,
            id: field.id || null,
            name: field.name || null,
            inputType: "checkbox",
            tagName: "input",
            label: directLabel,
            fieldType: fieldType2,
            htmlType: "checkbox",
            options: [
              { value: "true", text: "Yes" },
              { value: "false", text: "No" }
            ],
            placeholder: null,
            required: field.required,
            hasAriaLabel: !!field.getAttribute("aria-label"),
            sensitive: sensitivity2.sensitive,
            sensitiveCategory: sensitivity2.category || null,
            currentValue: field.checked ? "true" : "false",
            confidence: 0
          };
          fieldInfo2.confidence = computeConfidence(fieldInfo2);
          results.push(fieldInfo2);
          continue;
        }
        if (field.tagName === "SELECT") {
          const label2 = extractLabel(field);
          const fieldType2 = determineFieldType(field, label2);
          const sensitivity2 = checkSensitive(label2, fieldType2);
          const options = extractSelectOptions(field);
          const fieldInfo2 = {
            element: field,
            id: field.id || null,
            name: field.name || null,
            inputType: "select",
            tagName: "select",
            label: label2,
            fieldType: fieldType2,
            htmlType: "select",
            options,
            placeholder: null,
            required: field.required,
            hasAriaLabel: !!field.getAttribute("aria-label"),
            sensitive: sensitivity2.sensitive,
            sensitiveCategory: sensitivity2.category || null,
            currentValue: field.value || "",
            confidence: 0
          };
          fieldInfo2.confidence = computeConfidence(fieldInfo2);
          results.push(fieldInfo2);
          continue;
        }
        const isInputCombobox = field.tagName === "INPUT" && (field.getAttribute("list") || field.getAttribute("aria-haspopup") === "listbox" || (field.getAttribute("aria-autocomplete") || "").toLowerCase() === "list");
        if (isInputCombobox) {
          const label2 = extractLabel(field);
          const fieldType2 = determineFieldType(field, label2);
          const sensitivity2 = checkSensitive(label2, fieldType2);
          const options = extractInputComboboxOptions(field);
          const fieldInfo2 = {
            element: field,
            id: field.id || null,
            name: field.name || null,
            inputType: "combobox",
            tagName: "input",
            label: label2,
            fieldType: fieldType2,
            htmlType: "combobox",
            options,
            placeholder: field.placeholder || null,
            required: field.required,
            hasAriaLabel: !!field.getAttribute("aria-label"),
            sensitive: sensitivity2.sensitive,
            sensitiveCategory: sensitivity2.category || null,
            currentValue: field.value || "",
            confidence: 0
          };
          fieldInfo2.confidence = computeConfidence(fieldInfo2);
          results.push(fieldInfo2);
          continue;
        }
        const label = extractLabel(field);
        const fieldType = determineFieldType(field, label);
        const sensitivity = checkSensitive(label, fieldType);
        const fieldInfo = {
          element: field,
          id: field.id || null,
          name: field.name || null,
          inputType: field.type || "text",
          tagName: field.tagName.toLowerCase(),
          label,
          fieldType,
          htmlType: field.type || "text",
          options: null,
          placeholder: field.placeholder || null,
          required: field.required,
          hasAriaLabel: !!field.getAttribute("aria-label"),
          sensitive: sensitivity.sensitive,
          sensitiveCategory: sensitivity.category || null,
          currentValue: field.value || "",
          confidence: 0
        };
        fieldInfo.confidence = computeConfidence(fieldInfo);
        results.push(fieldInfo);
      }
      const customDropdowns = scanCustomDropdowns(results);
      results.push(...customDropdowns);
      console.log(`[FormSage] Analyzed ${results.length} form fields (${customDropdowns.length} custom dropdowns)`);
      return results;
    });
  }
  function scanCustomDropdowns(existingResults) {
    const customFields = [];
    const existingIds = new Set(existingResults.map((f) => f.id).filter(Boolean));
    const existingNames = new Set(existingResults.map((f) => f.name).filter(Boolean));
    const existingLabels = new Set(existingResults.map((f) => (f.label || "").toLowerCase()).filter(Boolean));
    const customSelectors = [
      '[role="combobox"]:not(input):not(select):not(textarea)',
      '[aria-haspopup="listbox"]:not(input):not(select)',
      '[data-automation-id*="select"]:not(input):not(select)',
      '[data-automation-id*="dropdown"]:not(input):not(select)'
    ];
    const candidates = document.querySelectorAll(customSelectors.join(", "));
    for (const el of candidates) {
      if (!isElementVisible(el)) continue;
      if (el.id && existingIds.has(el.id)) continue;
      const name = el.getAttribute("name") || el.getAttribute("data-automation-id") || null;
      if (name && existingNames.has(name)) continue;
      if (el.getAttribute("role") === "option" || el.getAttribute("role") === "listbox") continue;
      if (el.getAttribute("role") === "tab" || el.getAttribute("role") === "tabpanel") continue;
      if (el.closest('[role="tablist"], [role="navigation"], nav, header, footer')) continue;
      const ownText = el.textContent?.trim() || "";
      if (ownText.length > 80) continue;
      if (ownText.toLowerCase().includes("why am i") || ownText.toLowerCase().includes("learn more") || ownText.toLowerCase().includes("show more") || ownText.toLowerCase().includes("click here")) continue;
      const formContext = el.closest('form, fieldset, [role="form"], .form-group, .field-wrapper, [class*="form"], [data-automation-id]');
      if (!formContext) continue;
      const label = extractCustomDropdownLabel(el);
      if (!label) continue;
      if (label.length > 80) continue;
      if (existingLabels.has(label.toLowerCase())) continue;
      const options = extractCustomDropdownOptions(el);
      const fieldType = determineFieldType(el, label);
      const sensitivity = checkSensitive(label, fieldType);
      const fieldInfo = {
        element: el,
        id: el.id || null,
        name,
        inputType: "combobox",
        tagName: el.tagName.toLowerCase(),
        label,
        fieldType,
        htmlType: "combobox",
        options,
        placeholder: el.getAttribute("placeholder") || null,
        required: el.getAttribute("aria-required") === "true",
        hasAriaLabel: !!el.getAttribute("aria-label"),
        sensitive: sensitivity.sensitive,
        sensitiveCategory: sensitivity.category || null,
        currentValue: el.getAttribute("value") || (ownText.length < 40 ? ownText : ""),
        confidence: 0,
        isCustomWidget: true
      };
      fieldInfo.confidence = computeConfidence(fieldInfo);
      customFields.push(fieldInfo);
    }
    return customFields;
  }
  function extractCustomDropdownLabel(el) {
    const ariaLabel = el.getAttribute("aria-label");
    if (ariaLabel) return ariaLabel;
    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy) {
      const labelEl = document.getElementById(labelledBy);
      if (labelEl) return labelEl.textContent.trim();
    }
    if (el.id) {
      try {
        const label = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (label) return label.textContent.trim();
      } catch (e) {
      }
    }
    const prev = el.previousElementSibling;
    if (prev && ["LABEL", "SPAN", "P", "DIV", "H3", "H4", "H5"].includes(prev.tagName)) {
      const text = prev.textContent.trim();
      if (text && text.length < 100) return text;
    }
    const wrapper = el.closest("[data-automation-id], .form-group, .field-wrapper, .form-field");
    if (wrapper) {
      const labelEl = wrapper.querySelector('label, .label, [class*="label"]');
      if (labelEl && !labelEl.contains(el)) return labelEl.textContent.trim();
    }
    const placeholder = el.querySelector('[class*="placeholder"], [data-placeholder]');
    if (placeholder) return placeholder.textContent.trim();
    const own = el.textContent?.trim();
    if (own && own.length < 60 && own.length > 1) return own;
    return "";
  }
  function extractCustomDropdownOptions(trigger) {
    const options = [];
    const ownsId = trigger.getAttribute("aria-owns") || trigger.getAttribute("aria-controls");
    if (ownsId) {
      const listbox = document.getElementById(ownsId);
      if (listbox) {
        const items = listbox.querySelectorAll('[role="option"], li, [data-value]');
        for (const item of items) {
          const text = item.textContent?.trim();
          const value = item.getAttribute("data-value") || item.getAttribute("value") || text;
          if (text && text !== "") {
            options.push({ value, text });
          }
        }
      }
    }
    if (options.length === 0) {
      const container = trigger.closest("[data-automation-id], .form-group, .field-wrapper") || trigger.parentElement;
      if (container) {
        const listbox = container.querySelector('[role="listbox"]');
        if (listbox) {
          const items = listbox.querySelectorAll('[role="option"], li');
          for (const item of items) {
            const text = item.textContent?.trim();
            const value = item.getAttribute("data-value") || item.getAttribute("value") || text;
            if (text && text !== "") {
              options.push({ value, text });
            }
          }
        }
      }
    }
    return options;
  }
  async function detectFormSections() {
    return executeWithGuard("detect_sections", async () => {
      const sections = [];
      const fieldsets = document.querySelectorAll("fieldset");
      for (const fieldset of fieldsets) {
        const legend = fieldset.querySelector("legend");
        sections.push({
          type: "fieldset",
          title: legend?.textContent?.trim() || "Unnamed Section",
          element: fieldset
        });
      }
      const forms = document.querySelectorAll("form");
      for (const form of forms) {
        const headers = form.querySelectorAll("h2, h3, h4");
        for (const header of headers) {
          sections.push({
            type: "header",
            title: header.textContent.trim(),
            element: header
          });
        }
      }
      return sections;
    });
  }

  // src/agents/matcher.js
  var FieldMappings = {
    "email": ["contact.email"],
    "phone": ["contact.phone"],
    "firstName": ["personal.first_name"],
    "lastName": ["personal.last_name"],
    "fullName": ["personal.first_name", "personal.last_name"],
    // Combine
    "address": ["address.street"],
    "city": ["address.city"],
    "state": ["address.state"],
    "zip": ["address.zip"],
    "county": ["address.county"],
    "country": ["address.country"],
    "company": ["work_experience.0.company"],
    "jobTitle": ["work_experience.0.title"],
    "linkedin": ["contact.linkedin"],
    "github": ["contact.github"],
    "website": ["contact.portfolio"],
    "gender": ["eeo.gender"],
    "ethnicity": ["eeo.ethnicity"],
    "veteran": ["eeo.veteran_status"],
    "disability": ["eeo.disability_status"],
    "workAuth": ["work_authorization.authorized"],
    "sponsorship": ["work_authorization.sponsorship_needed"],
    "startDate": ["work_authorization.earliest_start_date"]
  };
  function getNestedValue(obj, path) {
    if (!obj || !path) return void 0;
    const parts = path.split(".");
    let current = obj;
    for (const part of parts) {
      if (current === null || current === void 0) return void 0;
      if (/^\d+$/.test(part)) {
        current = current[parseInt(part, 10)];
      } else {
        current = current[part];
      }
    }
    return current;
  }
  function matchField(fieldInfo, profile) {
    const mappings = FieldMappings[fieldInfo.fieldType];
    if (!mappings) {
      return {
        value: null,
        confidence: 0,
        source: null,
        ambiguous: false,
        needsAI: true
      };
    }
    if (mappings.length > 1 && fieldInfo.fieldType === "fullName") {
      const values = mappings.map((path) => getNestedValue(profile, path)).filter(Boolean);
      if (values.length > 0) {
        return {
          value: values.join(" "),
          confidence: 0.8,
          source: mappings.join(" + "),
          ambiguous: false,
          needsAI: false
        };
      }
    }
    for (const path of mappings) {
      const value = getNestedValue(profile, path);
      if (value && value !== "") {
        return {
          value: String(value),
          confidence: fieldInfo.confidence * 0.9,
          source: path,
          ambiguous: false,
          needsAI: false
        };
      }
    }
    return {
      value: null,
      confidence: 0,
      source: null,
      ambiguous: mappings.length > 1,
      needsAI: true
    };
  }
  function matchSelectOptionFromData(options, suggestedValue) {
    if (!suggestedValue || !options || options.length === 0) {
      return { matchedValue: null, matchedIndex: -1, exact: false };
    }
    const normalizedSuggestion = suggestedValue.toLowerCase().trim();
    for (let i = 0; i < options.length; i++) {
      const optText = (options[i].text || "").toLowerCase().trim();
      const optValue = (options[i].value || "").toLowerCase().trim();
      if (optText === normalizedSuggestion || optValue === normalizedSuggestion) {
        return { matchedValue: options[i].value, matchedIndex: i, exact: true };
      }
    }
    for (let i = 0; i < options.length; i++) {
      const optText = (options[i].text || "").toLowerCase().trim();
      if (optText.includes(normalizedSuggestion) || normalizedSuggestion.includes(optText)) {
        return { matchedValue: options[i].value, matchedIndex: i, exact: false };
      }
    }
    return { matchedValue: null, matchedIndex: -1, exact: false };
  }
  async function matchFieldsToProfile(fields, profile) {
    return executeWithGuard("match_profile", async () => {
      if (!profile) {
        console.warn("[FormSage] No profile data available for matching");
        return fields.map((f) => ({ ...f, match: null }));
      }
      const results = [];
      for (const field of fields) {
        const match = matchField(field, profile);
        if (match.value && field.options && field.options.length > 0) {
          const optionMatch = matchSelectOptionFromData(field.options, match.value);
          if (optionMatch.matchedValue) {
            match.value = optionMatch.matchedValue;
            match.optionIndex = optionMatch.matchedIndex;
            match.exactOptionMatch = optionMatch.exact;
          } else if (field.htmlType === "select" || field.htmlType === "radio" || field.htmlType === "combobox") {
            match.needsAI = true;
            match.unmatchedValue = match.value;
            match.value = null;
            match.confidence = 0;
          }
        }
        if (field.htmlType === "checkbox" && match.value) {
          const val = match.value.toLowerCase();
          match.value = val === "true" || val === "yes" || val === "1" ? "true" : "false";
        }
        results.push({
          ...field,
          match
        });
      }
      console.log(`[FormSage] Matched ${results.filter((r) => r.match?.value).length}/${results.length} fields`);
      return results;
    });
  }
  async function rankSuggestions(matches) {
    return executeWithGuard("rank_suggestions", async () => {
      return [...matches].sort((a, b) => {
        const confA = a.match?.confidence || 0;
        const confB = b.match?.confidence || 0;
        return confB - confA;
      }).map((match, index) => ({
        ...match,
        rank: index + 1
      }));
    });
  }
  async function flagAmbiguities(matches) {
    return executeWithGuard("flag_ambiguity", async () => {
      return matches.map((match) => {
        const warnings = [];
        if (match.match?.ambiguous) {
          warnings.push("Multiple possible matches");
        }
        if (match.match?.confidence > 0 && match.match?.confidence < 0.6) {
          warnings.push("Low confidence match");
        }
        if (match.sensitive) {
          warnings.push(`Sensitive field: ${match.sensitiveCategory}`);
        }
        if (match.match?.needsAI) {
          warnings.push("Consider AI assistance");
        }
        return {
          ...match,
          warnings
        };
      });
    });
  }
  function getMatchSummary(matches) {
    const total = matches.length;
    const matched = matches.filter((m) => m.match?.value).length;
    const highConfidence = matches.filter((m) => (m.match?.confidence || 0) >= 0.8).length;
    const sensitive = matches.filter((m) => m.sensitive).length;
    const needsAI = matches.filter((m) => m.match?.needsAI).length;
    return {
      total,
      matched,
      unmatched: total - matched,
      highConfidence,
      sensitive,
      needsAI,
      matchRate: total > 0 ? Math.round(matched / total * 100) : 0
    };
  }

  // src/content/content-script.js
  async function executeFill(fieldsToFill) {
    return executeWithGuard("fill_field", async () => {
      let filledCount = 0;
      const errors = [];
      const SKIP_FILL_VALUES = /* @__PURE__ */ new Set(["not disabled", "disabled", "optional", "required"]);
      for (const fieldData of fieldsToFill) {
        try {
          const val = (fieldData.value || "").trim().toLowerCase();
          if (SKIP_FILL_VALUES.has(val) || val === "") {
            continue;
          }
          let element = null;
          if (fieldData.id) {
            element = document.getElementById(fieldData.id);
          }
          if (!element && fieldData.name) {
            element = document.querySelector(`[name="${CSS.escape(fieldData.name)}"]`);
          }
          if (!element && fieldData.name) {
            element = document.querySelector(`[data-automation-id="${CSS.escape(fieldData.name)}"]`);
          }
          if (!element && fieldData.label && fieldData.htmlType === "combobox") {
            element = document.querySelector(`[aria-label="${CSS.escape(fieldData.label)}"]`);
          }
          if (!element) {
            errors.push(`Field not found: ${fieldData.id || fieldData.name || fieldData.label}`);
            continue;
          }
          const htmlType = fieldData.htmlType || element.type || "text";
          if (htmlType === "radio") {
            const radios = document.querySelectorAll(
              `input[type="radio"][name="${CSS.escape(fieldData.name)}"]`
            );
            let found = false;
            for (const radio of radios) {
              if (radio.value === fieldData.value) {
                radio.checked = true;
                radio.dispatchEvent(new Event("change", { bubbles: true }));
                radio.dispatchEvent(new Event("input", { bubbles: true }));
                highlightElement(radio);
                found = true;
                break;
              }
            }
            if (!found) {
              const normalized = fieldData.value.toLowerCase().trim();
              for (const radio of radios) {
                if (radio.value.toLowerCase().trim().includes(normalized) || normalized.includes(radio.value.toLowerCase().trim())) {
                  radio.checked = true;
                  radio.dispatchEvent(new Event("change", { bubbles: true }));
                  radio.dispatchEvent(new Event("input", { bubbles: true }));
                  highlightElement(radio);
                  found = true;
                  break;
                }
              }
            }
            if (found) filledCount++;
            else errors.push(`No matching radio option for: ${fieldData.name}`);
            continue;
          }
          if (htmlType === "checkbox-group") {
            let checkboxes = [];
            if (fieldData.name) {
              checkboxes = Array.from(document.querySelectorAll(
                `input[type="checkbox"][name="${CSS.escape(fieldData.name)}"]`
              ));
            }
            if (checkboxes.length <= 1 && fieldData.label && fieldData.label.length > 5) {
              const questionSnippet = fieldData.label.substring(0, 80).trim();
              const allTextNodes = document.querySelectorAll("p, legend, div, span, label, h3, h4, h5");
              for (const el of allTextNodes) {
                const text = el.textContent.trim();
                if (text.length < 15) continue;
                const hasMatch = text.includes(questionSnippet) || questionSnippet.includes(text.substring(0, 80));
                if (hasMatch) {
                  const container = el.closest('.question, .field, .form-group, .field-wrapper, fieldset, [class*="question"], [class*="field"]') || el.parentElement;
                  if (container) {
                    const inContainer = container.querySelectorAll('input[type="checkbox"]');
                    if (inContainer.length >= 2) {
                      checkboxes = Array.from(inContainer);
                      break;
                    }
                  }
                }
              }
            }
            let found = false;
            const targetVal = (fieldData.value || "").toLowerCase().trim();
            for (const cb of checkboxes) {
              let cbLabel = "";
              if (cb.id) {
                try {
                  const lbl = document.querySelector(`label[for="${CSS.escape(cb.id)}"]`);
                  if (lbl) cbLabel = lbl.textContent.trim().toLowerCase();
                } catch (e) {
                }
              }
              if (!cbLabel) {
                const parentLbl = cb.closest("label");
                if (parentLbl) {
                  const clone = parentLbl.cloneNode(true);
                  clone.querySelectorAll("input").forEach((el) => el.remove());
                  cbLabel = clone.textContent.trim().toLowerCase();
                }
              }
              const cbValue = (cb.value || "").toLowerCase().trim();
              if (cbLabel === targetVal || cbValue === targetVal || cbLabel.includes(targetVal) || targetVal.includes(cbLabel)) {
                cb.checked = true;
                cb.dispatchEvent(new Event("change", { bubbles: true }));
                cb.dispatchEvent(new Event("click", { bubbles: true }));
                highlightElement(cb);
                found = true;
                break;
              }
            }
            if (found) filledCount++;
            else errors.push(`No matching checkbox option for: ${fieldData.label || fieldData.name}`);
            continue;
          }
          if (htmlType === "checkbox") {
            const shouldCheck = fieldData.value === "true" || fieldData.value === "yes" || fieldData.value === "1";
            if (element.checked !== shouldCheck) {
              element.checked = shouldCheck;
              element.dispatchEvent(new Event("change", { bubbles: true }));
              element.dispatchEvent(new Event("input", { bubbles: true }));
            }
            highlightElement(element);
            filledCount++;
            continue;
          }
          if (htmlType === "select" || element.tagName === "SELECT") {
            const options = Array.from(element.options);
            let matched = false;
            for (const opt of options) {
              if (opt.value === fieldData.value) {
                element.value = opt.value;
                matched = true;
                break;
              }
            }
            if (!matched) {
              const normalized = fieldData.value.toLowerCase().trim();
              for (const opt of options) {
                const optText = opt.text.toLowerCase().trim();
                if (optText === normalized || optText.includes(normalized) || normalized.includes(optText)) {
                  element.value = opt.value;
                  matched = true;
                  break;
                }
              }
            }
            if (matched) {
              element.dispatchEvent(new Event("change", { bubbles: true }));
              element.dispatchEvent(new Event("input", { bubbles: true }));
              highlightElement(element);
              filledCount++;
            } else {
              errors.push(`No matching option for ${fieldData.name}: "${fieldData.value}"`);
            }
            continue;
          }
          if (htmlType === "combobox") {
            const filled = await fillCustomDropdown(element, fieldData);
            if (filled) {
              highlightElement(element);
              filledCount++;
            } else {
              errors.push(`Could not select option for custom dropdown: ${fieldData.name || fieldData.label}`);
            }
            continue;
          }
          const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
            window.HTMLInputElement.prototype,
            "value"
          )?.set;
          const nativeTextareaValueSetter = Object.getOwnPropertyDescriptor(
            window.HTMLTextAreaElement.prototype,
            "value"
          )?.set;
          const setter = element.tagName === "TEXTAREA" ? nativeTextareaValueSetter : nativeInputValueSetter;
          if (setter) {
            setter.call(element, fieldData.value);
          } else {
            element.value = fieldData.value;
          }
          element.dispatchEvent(new Event("input", { bubbles: true }));
          element.dispatchEvent(new Event("change", { bubbles: true }));
          element.dispatchEvent(new Event("blur", { bubbles: true }));
          highlightElement(element);
          filledCount++;
        } catch (error) {
          errors.push(`Error filling ${fieldData.id || fieldData.name}: ${error.message}`);
        }
      }
      console.log(`[FormSage] Filled ${filledCount}/${fieldsToFill.length} fields`);
      return {
        success: errors.length === 0,
        filledCount,
        errors
      };
    });
  }
  async function fillCustomDropdown(trigger, fieldData) {
    const targetValue = (fieldData.value || "").toLowerCase().trim();
    if (!targetValue) return false;
    try {
      trigger.click();
      trigger.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      trigger.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 300));
      let listbox = null;
      const ownsId = trigger.getAttribute("aria-owns") || trigger.getAttribute("aria-controls");
      if (ownsId) {
        listbox = document.getElementById(ownsId);
      }
      if (!listbox) {
        const allListboxes = document.querySelectorAll('[role="listbox"], [role="menu"], ul[aria-expanded="true"]');
        for (const lb of allListboxes) {
          const rect = lb.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            listbox = lb;
            break;
          }
        }
      }
      if (!listbox) {
        const container = trigger.closest("[data-automation-id], .form-group, .field-wrapper") || trigger.parentElement;
        if (container) {
          listbox = container.querySelector('[role="listbox"], ul, .dropdown-menu, [class*="option"], [class*="menu"]');
        }
      }
      if (!listbox) {
        document.body.click();
        return false;
      }
      const optionItems = Array.from(listbox.querySelectorAll('[role="option"], li, [data-value]'));
      let matched = false;
      let bestItem = null;
      for (const item of optionItems) {
        const text = (item.textContent || "").trim().toLowerCase();
        const dataValue = (item.getAttribute("data-value") || "").toLowerCase();
        if (text === targetValue || dataValue === targetValue || text.includes(targetValue) || targetValue.includes(text)) {
          bestItem = item;
          matched = true;
          break;
        }
      }
      if (!matched && targetValue.length > 15) {
        const keywords = targetValue.split(/\s+/).filter((w) => w.length > 3).map((w) => w.toLowerCase());
        const optionKeywordHints = {
          "university": ["university", "college", "school", "campus", "student", "research", "publication", "academic"],
          "referral": ["referral", "referred", "friend", "colleague", "someone"],
          "job board": ["job", "board", "linkedin", "indeed", "glassdoor", "career"],
          "social media": ["social", "twitter", "facebook", "linkedin", "instagram"],
          "recruiter": ["recruiter", "recruiting", "recruitment", "headhunter"],
          "internal": ["internal", "employee", "current"],
          "contractor": ["contractor", "conversion"],
          "event": ["event", "fair", "conference", "career fair"]
        };
        let bestScore = 0;
        for (const item of optionItems) {
          const optText = (item.textContent || "").trim().toLowerCase();
          let score = 0;
          for (const kw of keywords) {
            if (optText.includes(kw)) score += 2;
            for (const [hintKey, hintWords] of Object.entries(optionKeywordHints)) {
              if (optText.includes(hintKey) && hintWords.some((h) => kw.includes(h) || h.includes(kw))) score += 3;
            }
          }
          if (score > bestScore) {
            bestScore = score;
            bestItem = item;
          }
        }
        if (bestItem) matched = true;
      }
      if (matched && bestItem) {
        bestItem.scrollIntoView({ block: "nearest" });
        bestItem.click();
        bestItem.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        bestItem.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      } else if (!matched) {
        document.body.click();
        trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
      return matched;
    } catch (error) {
      console.warn(`[FormSage] Custom dropdown fill failed:`, error);
      return false;
    }
  }
  function highlightElement(element) {
    element.style.outline = "2px solid #4f46e5";
    element.style.outlineOffset = "2px";
    setTimeout(() => {
      element.style.outline = "";
      element.style.outlineOffset = "";
    }, 3e3);
  }
  async function clearFields(fieldsToClear) {
    return executeWithGuard("clear_field", async () => {
      let clearedCount = 0;
      for (const fieldData of fieldsToClear) {
        try {
          let element = null;
          if (fieldData.id) {
            element = document.getElementById(fieldData.id);
          }
          if (!element && fieldData.name) {
            element = document.querySelector(`[name="${CSS.escape(fieldData.name)}"]`);
          }
          if (element) {
            element.value = "";
            element.dispatchEvent(new Event("input", { bubbles: true }));
            element.dispatchEvent(new Event("change", { bubbles: true }));
            element.style.outline = "";
            element.style.outlineOffset = "";
            clearedCount++;
          }
        } catch (error) {
          console.warn(`[FormSage] Failed to clear field: ${error.message}`);
        }
      }
      return { success: true, clearedCount };
    });
  }
  function serializeFields(fields) {
    return fields.map((field) => {
      const { element, ...serializable } = field;
      return serializable;
    });
  }
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    console.log("[FormSage] Received message:", message.action);
    if (message.action === "analyzeAndMatch") {
      (async () => {
        try {
          const fields = await analyzePageFields();
          const matched = await matchFieldsToProfile(fields, message.profile);
          const ranked = await rankSuggestions(matched);
          const flagged = await flagAmbiguities(ranked);
          const summary = getMatchSummary(flagged);
          const sections = await detectFormSections();
          sendResponse({
            fields: serializeFields(flagged),
            summary,
            sections: sections.map((s) => ({ type: s.type, title: s.title }))
          });
        } catch (error) {
          console.error("[FormSage] Analysis error:", error);
          sendResponse({ error: error.message });
        }
      })();
      return true;
    }
    if (message.action === "executeFill") {
      setExecutionContext({ userTriggered: true });
      (async () => {
        try {
          const result = await executeFill(message.fields);
          sendResponse(result);
        } catch (error) {
          sendResponse({ success: false, error: error.message });
        } finally {
          resetToAutonomous();
        }
      })();
      return true;
    }
    if (message.action === "clearFields") {
      setExecutionContext({ userTriggered: true });
      (async () => {
        try {
          const result = await clearFields(message.fields);
          sendResponse(result);
        } catch (error) {
          sendResponse({ success: false, error: error.message });
        } finally {
          resetToAutonomous();
        }
      })();
      return true;
    }
    return false;
  });
  console.log("[FormSage] Content script loaded");
})();
