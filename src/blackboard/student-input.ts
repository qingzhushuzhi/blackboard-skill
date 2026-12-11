// 学生在「想一想」里写的字：只是「好 / ok / 明白了」这类应答时当作「想好了」，不交给老师续讲
// （交给老师只会把后面要讲的先讲一遍）。移动端按同一规则处理。

const ACK = /^(?:ok|okay|好|好的|好吧|嗯+|哦+|噢+|行|可以|收到|明白|明白了|懂了|知道了|清楚了|对|是的|没问题|继续|go)[!！。.~～]*$/i;

export function isAcknowledgement(text: string): boolean {
  return ACK.test(text.trim().replace(/\s+/g, ''));
}
