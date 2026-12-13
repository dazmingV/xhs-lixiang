import { normalizeTextTypography } from "./note-typography.ts";
import { defaultVehicle } from "./vehicle-profile.ts";

const exterior = [
  { title: "前侧全景", shot: "从左前方约 45° 平视，保留完整车身和四周环境。让车头朝向留白，树影或建筑倒影顺着引擎盖延伸。" },
  { title: "正侧轮廓", shot: "退到车侧正中，镜头与车门垂直，保持两轮等大。把车放在画面下半部，用远景交代地点和天气。" },
  { title: "车尾与远景", shot: "从右后方略低处斜拍，保留贯穿尾灯与后轮，让地面线条从车尾引向远处，车身只占半幅。" },
  { title: "车窗倒影", shot: "贴近后侧窗斜拍，焦点落在玻璃中的环境倒影。用窗框分隔虚实，留一小段车门和门把手交代比例。" },
  { title: "轮毂与地面", shot: "蹲至前轮轴心高度，近拍轮毂、轮拱与地面的接触处。突出路面纹理、轮胎阴影和车漆反光，轮辐照实拍还原。" },
  { title: "车头灯组", shot: "沿前翼子板向车头拍局部，细长灯带从近处延伸到远端。机盖上留出环境映色，车标与灯组边缘清楚。" },
];

const interior = [
  { title: "副驾望向窗外", shot: "从中控扶手上方侧拍副驾，座垫在近处，窗外景物在远处。用车窗框住环境，控制玻璃反光，保留门把手和圆形扬声器。" },
  { title: "后排空间", shot: "从左后门外斜向车内拍，白色门框只留窄边。用连排座垫、椅背口袋、中央双出风口呈现前后距离和脚下光线。" },
  { title: "中央扶手特写", shot: "从副驾向中央扶手俯拍，近处是皮革缝线和并排双杯架。让场景中的光影落在扶手上，保留自然使用痕迹。" },
  { title: "前舱全貌", shot: "从后排中间坐姿高度朝前拍摄，带到左侧方向盘、中央出风口和双矩形屏幕。前挡外保留环境层次，屏幕不出现可读地址。" },
  { title: "后座看风景", shot: "坐在右后排，横向拍对侧车门和窗外。用近处的头枕边缘做前景，让侧窗里的景物成为主体，避开前挡和仪表盘。" },
  { title: "门板细节", shot: "从车内沿门板贴近拍摄，以金属拉手和扬声器网孔为焦点，扶手与窗沿形成斜线，表现材质和环境光的色差。" },
];

export const shotSets = {
  整组: [exterior[0], exterior[1], interior[0], interior[1], interior[2], exterior[2]],
  只拍外观: exterior,
  只拍内饰: interior,
};

export function buildPromptSet(description: string, scope: keyof typeof shotSets = "整组") {
  const scene = normalizeTextTypography(description);
  if (!scene || description.trim().length > 2000) throw new Error("请输入 1 至 2000 字的画面描述。");
  return shotSets[scope].map(({ title, shot }) => ({
    title,
    text: [
      `拍摄主题：${scene}`,
      `车辆：${defaultVehicle}。以明确指定的车型和车主实拍为准，同款图库只补充可见结构，风格样图只参考光色。`,
      `取景：${shot}`,
      "按主题还原地点、天气、光向和随车物品，保留车身比例、灯组、轮毂和两排五座布局。未要求时不添加人物。遮挡可读车牌和隐私信息。",
      "单张 3:4 竖幅，车主手机随拍，自然曝光，保留远景和日常细节。避免棚拍光、过度虚化、拼图、字幕和水印。",
    ].join("\n"),
  }));
}
