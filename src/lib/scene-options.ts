export const times = { day: "白天", dusk: "傍晚", night: "夜晚" } as const;
export const places = { street: "街道", garage: "车库", outdoors: "户外停车场" } as const;
export type Scene = { sourceTime: string; sourcePlace: string; targetTime: string; targetPlace: string; details: string };

export function validateScene(scene: Scene) {
  if (![scene.sourceTime, scene.targetTime].every((value) => Object.hasOwn(times, value))
    || ![scene.sourcePlace, scene.targetPlace].every((value) => Object.hasOwn(places, value))) {
    throw new Error("请选择原图与目标的时间和地点。");
  }
  if (scene.sourceTime === scene.targetTime || scene.sourcePlace === scene.targetPlace) {
    throw new Error("目标时间和地点都应区别于原图，请重新选择。");
  }
  if (typeof scene.details !== "string" || scene.details.length > 400) throw new Error("补充描述须在 400 字以内。");
}

export function scenePrompts(scene: Scene, width: number, height: number) {
  validateScene(scene);
  const time = times[scene.targetTime as keyof typeof times];
  const place = places[scene.targetPlace as keyof typeof places];
  const source = `${times[scene.sourceTime as keyof typeof times]}的${places[scene.sourcePlace as keyof typeof places]}`;
  const composition = height > width ? "竖幅构图" : width > height ? "横幅构图" : "方形构图";
  const environment = scene.targetPlace === "garage" ? "封闭室内的空车库，清晰的墙面和顶灯，整洁的水泥地面" : scene.targetPlace === "street" ? "安静空旷的街道，远处街景，平整的路面" : "空旷的户外停车场，远处绿植，平整的地面";
  const lighting = scene.targetTime === "night" ? "夜间环境，柔和明亮的照明照亮停车区域，真实自然的暗部，不要漆黑" : scene.targetTime === "dusk" ? "傍晚的暖色柔光，天空或环境呈现日落后的柔和色彩" : "白天自然光，柔和清晰的环境";
  return {
    background: `写实建筑空间摄影，${time}的${place}。${environment}。${lighting}。${composition}，相机保持平视，透视自然，画面下方以宽阔、连续、没有遮挡的空白地面为主。整个场景完全空置，只绘制环境，不生成任何汽车、车辆、人物、文字、标牌、数字、角标或水印。${scene.details.trim()}`,
    edit: `使用上传的原图，仅保留并复用图中的车辆主体。将原来的${source}改为${time}的${place}。保持车辆原拍摄角度、车型、车身颜色、车灯、轮毂、车标与车身比例，不重画或改变这些结构。移除原背景，按新环境匹配亮度、色温、边缘和接地阴影，避免悬浮、白边与贴图感。不要增加其他车辆、人物、文字、角标或水印。${scene.details.trim()}`,
  };
}
