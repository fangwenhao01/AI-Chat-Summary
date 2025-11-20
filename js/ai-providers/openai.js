/**
 * OpenAI服务提供商
 */

class OpenAIProvider extends AIProviderBase {
  constructor(apiKey, config = {}) {
    super(apiKey, {
      endpoint: config.endpoint || 'https://api.openai.com/v1/chat/completions',
      model: config.model || 'gpt-3.5-turbo',
      temperature: config.temperature,
      maxTokens: config.maxTokens
    });
    this.name = 'OpenAI';
    
    // OpenAI定价(2024年价格,单位:美元/百万token)
    this.pricing = {
      input: 0.5,   // $0.5/M tokens
      output: 1.5   // $1.5/M tokens
    };
    
    // 可用模型列表
    this.availableModels = [
      { value: 'gpt-3.5-turbo', label: 'GPT-3.5 Turbo' },
      { value: 'gpt-4', label: 'GPT-4' },
      { value: 'gpt-4-turbo', label: 'GPT-4 Turbo' },
      { value: 'gpt-4o', label: 'GPT-4o' },
      { value: 'gpt-4o-mini', label: 'GPT-4o Mini' }
    ];
  }

  /**
   * 调用OpenAI API
   */
  async call(prompt, options = {}) {
    console.log('---------- OpenAI API 调用详细日志 ----------');
    console.log('AI-Chat-Summary: 📤 开始调用 OpenAI API');
    console.log('AI-Chat-Summary:   模型:', options.model || this.model);
    console.log('AI-Chat-Summary:   Temperature:', options.temperature !== undefined ? options.temperature : this.temperature);
    console.log('AI-Chat-Summary:   Max Tokens:', options.max_tokens !== undefined ? options.max_tokens : this.maxTokens);
    console.log('AI-Chat-Summary:   Prompt 长度:', prompt.length, '字符');
    
    try {
      const body = this.buildRequestBody(prompt, options);
      console.log('AI-Chat-Summary: 📝 请求体构建完成');
      console.log('AI-Chat-Summary:   消息数:', body.messages.length);
      
      console.log('AI-Chat-Summary: 🌐 发送 HTTP 请求到:', this.endpoint);
      const response = await this.sendRequest(body, false);
      console.log('AI-Chat-Summary: ✓ HTTP 响应状态:', response.status);
      
      console.log('AI-Chat-Summary: 📥 解析 JSON 响应...');
      const data = await response.json();
      console.log('AI-Chat-Summary: ✓ JSON 解析成功');
      console.log('AI-Chat-Summary:   响应数据结构:', JSON.stringify(data, null, 2));
      
      console.log('AI-Chat-Summary: 🔍 提取响应内容...');
      const result = this.parseResponse(data);
      console.log('AI-Chat-Summary: ✓ 内容提取完成');
      console.log('AI-Chat-Summary:   返回内容长度:', result.length, '字符');
      
      if (result.length === 0) {
        console.warn('AI-Chat-Summary: ⚠️ 警告: AI 返回了空内容！');
        console.warn('AI-Chat-Summary:   请检查以下可能的原因:');
        console.warn('AI-Chat-Summary:   1. API Key 是否有效');
        console.warn('AI-Chat-Summary:   2. 模型是否支持');
        console.warn('AI-Chat-Summary:   3. 请求参数是否正确');
        console.warn('AI-Chat-Summary:   4. 账户是否有余额');
      } else {
        console.log('AI-Chat-Summary:   返回内容预览:', result.substring(0, 200) + '...');
      }
      
      console.log('---------- OpenAI API 调用结束 ----------');
      return result;
    } catch (error) {
      console.error('---------- OpenAI API 调用失败 ----------');
      console.error('AI-Chat-Summary: ❌ 错误类型:', error.name);
      console.error('AI-Chat-Summary: ❌ 错误信息:', error.message);
      console.error('AI-Chat-Summary: ❌ 错误堆栈:', error.stack);
      console.log('---------- OpenAI API 调用结束(失败) ----------');
      throw error;
    }
  }

  /**
   * 流式调用
   */
  async *callStream(prompt, options = {}) {
    try {
      const body = this.buildRequestBody(prompt, options);
      const response = await this.sendRequest(body, true);
      
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (line.startsWith('data: ')) {
            const data = line.substring(6);
            if (data === '[DONE]') continue;
            
            const content = this.parseStreamChunk(data);
            if (content) {
              yield content;
            }
          }
        }
      }
    } catch (error) {
      console.error('OpenAI流式调用失败:', error);
      throw error;
    }
  }

  /**
   * 估算成本(美元)
   */
  estimateCost(inputTokens, outputTokens) {
    const inputCost = (inputTokens / 1000000) * this.pricing.input;
    const outputCost = (outputTokens / 1000000) * this.pricing.output;
    return inputCost + outputCost;
  }

  /**
   * 构建请求体
   */
  buildRequestBody(prompt, options = {}) {
    return {
      model: options.model || this.model,
      messages: [
        {
          role: 'system',
          content: 'You are a professional assistant good at summarizing and organizing conversation records. Please provide concise and professional summaries.'
        },
        {
          role: 'user',
          content: prompt
        }
      ],
      temperature: options.temperature !== undefined ? options.temperature : this.temperature,
      max_tokens: options.max_tokens !== undefined ? options.max_tokens : this.maxTokens
    };
  }
}

// 导出
if (typeof window !== 'undefined') {
  window.OpenAIProvider = OpenAIProvider;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = OpenAIProvider;
}

