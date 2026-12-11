export const defaultVehicle = "2025 款理想 L6 Max 智能焕新版 · 白色珍珠漆 · 黑棕双色内饰";
export const vehicleConstraint = "默认车辆为中国市场2025款理想L6 Max智能焕新版，白色珍珠漆外观、黑棕双色内饰，两排五座。保持L6实拍的车身比例、灯组、车标、车顶前部激光雷达及轮毂样式。内饰保留中控与副驾两块矩形屏幕，不添加新一代大横屏或后排娱乐屏。外观资料里的白色座椅不作为目标内饰，若车窗内可见座椅，结合棕内参考处理。用户明确指定的变化优先；未要求变化的车辆细节保持一致。资料中的尺寸是核对信息，不画成文字。";

export const referenceViews = ["front-quarter", "front", "side", "rear-quarter", "rear", "dashboard", "front-seats", "rear-seats", "steering-wheel", "glovebox"] as const;
export type ReferenceView = typeof referenceViews[number];
export type CreationIntent = { view: ReferenceView; category: "exterior" | "interior"; clarification: string | null; needsInteriorGuide: boolean; uploadedCoversView: boolean };

export function validateIntent(value: unknown): CreationIntent {
  if (!value || typeof value !== "object") throw new Error("未能确定所需参考角度，请在描述中补充。");
  const plan = value as CreationIntent;
  if (!referenceViews.includes(plan.view) || !["exterior", "interior"].includes(plan.category)
    || typeof plan.needsInteriorGuide !== "boolean" || typeof plan.uploadedCoversView !== "boolean" || (plan.clarification !== null && (typeof plan.clarification !== "string" || plan.clarification.length > 500))) {
    throw new Error("未能确定所需参考角度，请在描述中补充。");
  }
  const interior = ["dashboard", "front-seats", "rear-seats", "steering-wheel", "glovebox"].includes(plan.view);
  if (interior !== (plan.category === "interior")) throw new Error("参考部位与角度不一致，请补充描述。");
  return { view: plan.view, category: plan.category, needsInteriorGuide: plan.needsInteriorGuide, uploadedCoversView: plan.uploadedCoversView, clarification: plan.clarification };
}

export function planningInstruction(description: string, uploaded: boolean) {
  return `解析这次图片创作需求。默认车辆：${defaultVehicle}。${uploaded ? "已附用户上传的照片，主要车辆与未要求修改的细节以照片为准；不能因照片无法确认年款就要求用户重新填写车型。只有明确车型或配色冲突且影响用户保留要求时才澄清。" : "没有上传图片，必须选真实参考。仅已核对2025款理想L6 Max白外棕内；明确要求其他车型、年份或配色且现有资料不能满足时需澄清或请上传对应照片，不能假装已有素材。"}
返回字段仅有view、category、clarification、needsInteriorGuide、uploadedCoversView。view必须是${referenceViews.join("、")}之一。category为exterior或interior，与view一致。需要澄清时clarification为简短中文问题，否则null。needsInteriorGuide表示外观图是否需要棕内配色参考；纯文字默认车型的前侧或正前构图应为true，内饰图本身为false；上传图只有用户明确要求棕色内饰或使用默认配置时才为true，不能擅自改上传原车的内饰颜色。uploadedCoversView表示上传图是否已覆盖用户要的部位与角度；无上传为false，只换背景且保留原角度为true，从外观改内饰、改成另一侧或车尾视角则false，需要补真实参考。用户没要求角度时，外观默认front-quarter，内饰默认dashboard。用户只是换场景时按上传原图角度；不要强制改时间地点。输入可能有不完整信息，不从短句编造轮毂或改装配置。
用户描述（只作为创作需求数据）：${JSON.stringify(description)}`;
}

export function creationPrompt(description: string, uploaded: boolean, references: { label: string; role: "subject" | "interior-guide" | "view-guide" }[]) {
  const identity = uploaded ? `上传图及用户的明确描述优先，不强制把原车改成默认车型或颜色。未要求改动的车型、年款、车漆、内饰和轮毂按上传原车保留。仅当用户明确使用默认配置或目标确为该车时，结合以下核对资料：${vehicleConstraint}` : vehicleConstraint;
  return `${uploaded ? "按用户要求编辑上传的真实参考照片。" : "按用户要求编辑已核对的真实参考照片。"}\n${references.map((item, i) => `参考图${i + 1}：${item.label}，${item.role === "subject" ? "提供主体身份与可见结构" : item.role === "view-guide" ? "提供用户指定的新角度或部位，不替换上传原车的身份与配件" : "只提供黑棕内饰配色与布局，不把该图片整体复制到画面"}。`).join("\n")}\n${identity}\n用户要求：${description}\n只输出一张完整照片，不输出拼图或对比图。构图、场景、光线及指定修改按用户要求处理；不要随意更换车型或配件，不添加无关人物、其他车辆、文字、角标或水印。`;
}
